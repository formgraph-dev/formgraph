import {
    createFormEngine,
    observeReads,
    type CreateFormEngineOptions,
    type EngineRegistry,
    type FieldController,
    type FormEngine,
} from "@formgraph/engine/core";
import { describe, expect, it } from "vitest";

import {
    runAdapterConformance,
    type AdapterRenderedElement,
    type AdapterRendererEntry,
    type MountedAdapter,
} from "../adapter.js";

/**
 * Minimal reference headless adapter used to validate every check in
 * `runAdapterConformance` end-to-end.
 */
function mountReferenceAdapter(
    engine: FormEngine,
    renderers: readonly AdapterRendererEntry[],
    opts?: {
        readonly onWarning?: (code: string, path: string) => void;
        readonly breakNoUnrelatedRerender?: boolean;
    },
): MountedAdapter {
    const cleanups: Array<() => void> = [];
    const elements = new Map<string, AdapterRenderedElement>();
    const rowInstanceStates = new Map<string, Record<string, unknown>>();
    const rowCleanups = new Map<string, Array<() => void>>();

    const builtinFallback: AdapterRendererEntry = {
        id: "builtin-fallback",
        fallback: true,
        render() {
            // Built-in minimal fallback renderer when host omits a fallback.
        },
    };

    const pickRenderer = (
        path: string,
        fieldType: string,
        widget?: string,
    ): AdapterRendererEntry => {
        if (widget) {
            const byWidget = renderers.find((r) => r.widget === widget);
            if (byWidget) return byWidget;
        }
        const byType = renderers.find(
            (r) => !r.widget && r.fieldType === fieldType,
        );
        if (byType) return byType;
        opts?.onWarning?.("W_NO_RENDERER", path);
        const fb = renderers.find((r) => r.fallback);
        return fb ?? builtinFallback;
    };

    const mountField = (
        path: string,
        instanceKey: string,
        bucket: Array<() => void>,
    ): void => {
        const ctrl: FieldController = engine.field(path);
        const compiled = engine.graph.getNode(ctrl.get().schemaPath);
        const fieldNode =
            compiled?.kind === "field"
                ? (compiled.node as {
                      readonly fieldType: string;
                      readonly ui?: { readonly variant?: string };
                  })
                : undefined;
        const renderer = pickRenderer(
            path,
            fieldNode?.fieldType ?? "text",
            fieldNode?.ui?.variant,
        );

        let instState = rowInstanceStates.get(instanceKey);
        if (!instState) {
            instState = {};
            rowInstanceStates.set(instanceKey, instState);
        }

        const el: AdapterRenderedElement = {
            path,
            get testId() {
                return ctrl.get().testId;
            },
            get ids() {
                return ctrl.ids;
            },
            focus() {
                // no-op DOM stub
            },
        };
        elements.set(path, el);
        const unregEl = ctrl.registerElement(el);
        bucket.push(() => {
            unregEl();
            if (elements.get(path) === el) {
                elements.delete(path);
            }
        });

        const doRender = (): void => {
            renderer.render({
                controller: ctrl,
                state: ctrl.get(),
                instanceState: instState!,
            });
        };
        doRender();

        const unsub = ctrl.subscribe(() => {
            doRender();
        });
        bucket.push(unsub);
    };

    // Mount top-level fields.
    for (const p of ["alpha", "beta", "unknownWidget"]) {
        mountField(p, p, cleanups);
    }

    if (opts?.breakNoUnrelatedRerender) {
        const unsubAll = engine.subscribeForm(() => {
            const ctrl = engine.field("alpha");
            const r = pickRenderer("alpha", "text", "x-custom-alpha");
            r.render({
                controller: ctrl,
                state: ctrl.get(),
                instanceState: rowInstanceStates.get("alpha") ?? {},
            });
        });
        cleanups.push(unsubAll);
    }

    // Mount array rows keyed by RowKey.
    const arrCtrl = engine.array("items");
    const syncRows = (): void => {
        const rows = arrCtrl.get().rows;
        const liveKeys = new Set(rows.map((r) => String(r.key)));

        // Tear down removed rows (and clean up stale index subscriptions before rebinding).
        for (const [key, fns] of Array.from(rowCleanups.entries())) {
            for (const fn of fns) fn();
            rowCleanups.delete(key);
            if (!liveKeys.has(key)) {
                rowInstanceStates.delete(`items:${key}:name`);
            }
        }

        for (const row of rows) {
            const key = String(row.key);
            const bucket: Array<() => void> = [];
            rowCleanups.set(key, bucket);
            mountField(`${row.path}.name`, `items:${key}:name`, bucket);
        }
    };
    syncRows();
    cleanups.push(arrCtrl.subscribe(syncRows));

    return {
        unmount() {
            for (const fns of rowCleanups.values()) {
                for (const fn of fns) fn();
            }
            rowCleanups.clear();
            for (const fn of cleanups.splice(0)) fn();
        },
        getElement(path: string) {
            return elements.get(path) ?? null;
        },
        getMarkup() {
            const a = engine.field("alpha");
            const b = engine.field("beta");
            const r0 = engine.field("items[0].name");
            return `<form><input id="${a.ids.input}" value="${JSON.stringify(a.get().value)}" /><input id="${b.ids.input}" value="${JSON.stringify(b.get().value)}" /><input id="${r0.ids.input}" value="${JSON.stringify(r0.get().value)}" /></form>`;
        },
        mountSelector<T>(select: () => T, onRender: (value: T) => void) {
            let last = select();
            onRender(last);
            return engine.subscribeForm(() => {
                const next = select();
                if (!Object.is(next, last)) {
                    last = next;
                    onRender(next);
                }
            });
        },
        mountEffect(effect: () => void) {
            let active = true;
            const subs = new Set<() => void>();
            const run = (): void => {
                if (!active) return;
                for (const u of subs) u();
                subs.clear();
                observeReads(effect, (handle) => {
                    subs.add(handle.subscribe(run));
                });
            };
            run();
            return () => {
                active = false;
                for (const u of subs) u();
                subs.clear();
            };
        },
    };
}

function createReferenceAdapterEngine(
    options: CreateFormEngineOptions<EngineRegistry>,
): FormEngine {
    let engineRef!: FormEngine;
    const engine = createFormEngine({
        ...options,
        onSubmitFailed:
            options.onSubmitFailed ??
            ((res) => {
                if (res.status === "invalid") {
                    const first = res.notices.find(
                        (n) => n.severity === "error",
                    );
                    if (first) {
                        void engineRef.field(first.path).focus();
                    }
                }
            }),
    });
    engineRef = engine;
    return engine;
}

function renderReferenceServer(engine: FormEngine): string {
    const a = engine.field("alpha");
    const b = engine.field("beta");
    const r0 = engine.field("items[0].name");
    return `<form><input id="${a.ids.input}" value="${JSON.stringify(a.get().value)}" /><input id="${b.ids.input}" value="${JSON.stringify(b.get().value)}" /><input id="${r0.ids.input}" value="${JSON.stringify(r0.get().value)}" /></form>`;
}

describe("runAdapterConformance", () => {
    it("passes all 12 conformance checks on a conforming adapter", async () => {
        const report = await runAdapterConformance({
            name: "reference-adapter",
            createEngine: createReferenceAdapterEngine,
            mount: (engine, renderers, opts) =>
                mountReferenceAdapter(engine, renderers, opts),
            renderServer: (engine) => renderReferenceServer(engine),
        });

        expect(report.passed).toBe(true);
        expect(report.checks).toHaveLength(12);
        expect(report.checks.every((c) => c.passed)).toBe(true);
    });

    it("detects and reports non-conforming adapter behavior", async () => {
        const report = await runAdapterConformance({
            name: "broken-adapter",
            throwOnFailure: false,
            createEngine: createReferenceAdapterEngine,
            mount: (engine, renderers, opts) =>
                mountReferenceAdapter(engine, renderers, {
                    ...opts,
                    breakNoUnrelatedRerender: true,
                }),
            renderServer: (engine) => renderReferenceServer(engine),
        });

        expect(report.passed).toBe(false);
        const failed = report.checks.find(
            (c) => c.id === "no-unrelated-rerender",
        );
        expect(failed?.passed).toBe(false);
    });
});
