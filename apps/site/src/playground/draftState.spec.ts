import type { Node } from "@formgraph/schema";
import { createRoot, createSignal, flush } from "solid-js";
import { describe, expect, it } from "vitest";

import { createKeyedDraft } from "./draftState";
import { readComputed, readDefaultValue } from "./fieldBehaviorHelpers";
import { readMapOptions } from "./optionsAndAssetHelpers";

describe("createKeyedDraft", () => {
    it("preserves default-value draft across unrelated node updates and resets when defaultValue or node id changes", () => {
        const { node, setNode, draft, dispose } = createRoot((disposeRoot) => {
            const [nodeSignal, setNodeSignal] = createSignal<Node>({
                kind: "field",
                id: "email",
                fieldType: "text",
                label: "Email",
                defaultValue: "a@b.com",
            } as unknown as Node);

            const keyedDraft = createKeyedDraft(
                () =>
                    `${nodeSignal().id}\0${readDefaultValue(nodeSignal()).rawJson}`,
                () => readDefaultValue(nodeSignal()).rawJson,
            );

            return {
                node: nodeSignal,
                setNode: setNodeSignal,
                draft: keyedDraft,
                dispose: disposeRoot,
            };
        });

        try {
            expect(draft.value()).toBe('"a@b.com"');
            expect(draft.dirty()).toBe(false);

            draft.setValue('"pending@example.com"');
            draft.setDirty(true);
            flush();

            expect(draft.value()).toBe('"pending@example.com"');
            expect(draft.dirty()).toBe(true);

            // Unrelated node update (e.g. label or validation message)
            setNode({
                ...(node() as unknown as Record<string, unknown>),
                label: "Work Email",
                validations: [{ type: "email", message: "Invalid email" }],
            } as unknown as Node);
            flush();

            expect(draft.value()).toBe('"pending@example.com"');
            expect(draft.dirty()).toBe(true);

            // Persisted defaultValue change resets the draft
            setNode({
                ...(node() as unknown as Record<string, unknown>),
                defaultValue: "saved@example.com",
            } as unknown as Node);
            flush();

            expect(draft.value()).toBe('"saved@example.com"');
            expect(draft.dirty()).toBe(false);
        } finally {
            dispose();
        }
    });

    it("preserves computed draft across unrelated node updates and resets when computed changes", () => {
        const { node, setNode, exprDraft, dispose } = createRoot(
            (disposeRoot) => {
                const [nodeSignal, setNodeSignal] = createSignal<Node>({
                    kind: "field",
                    id: "total",
                    fieldType: "number",
                    label: "Total",
                    computed: {
                        expr: {
                            lang: "json-logic",
                            expr: { var: "/subtotal" },
                        },
                        overridable: false,
                    },
                } as unknown as Node);

                const keyedDraft = createKeyedDraft(
                    () => {
                        const c = readComputed(nodeSignal());
                        return `${nodeSignal().id}\0${c ? `${c.overridable ? "1" : "0"}:${c.exprJson}` : "__none__"}`;
                    },
                    () => readComputed(nodeSignal())?.exprJson ?? "",
                );

                return {
                    node: nodeSignal,
                    setNode: setNodeSignal,
                    exprDraft: keyedDraft,
                    dispose: disposeRoot,
                };
            },
        );

        try {
            expect(exprDraft.value()).toContain("/subtotal");

            exprDraft.setValue(
                '{"lang":"json-logic","expr":{"var":"/edited"}}',
            );
            exprDraft.setDirty(true);
            flush();

            // Unrelated node update
            setNode({
                ...(node() as unknown as Record<string, unknown>),
                label: "Grand Total",
            } as unknown as Node);
            flush();

            expect(exprDraft.value()).toBe(
                '{"lang":"json-logic","expr":{"var":"/edited"}}',
            );
            expect(exprDraft.dirty()).toBe(true);

            // Actual computed update resets draft
            setNode({
                ...(node() as unknown as Record<string, unknown>),
                computed: {
                    expr: { lang: "json-logic", expr: { var: "/net" } },
                    overridable: true,
                },
            } as unknown as Node);
            flush();

            expect(exprDraft.value()).toContain("/net");
            expect(exprDraft.dirty()).toBe(false);
        } finally {
            dispose();
        }
    });

    it("preserves options map draft across unrelated node updates and resets when map options change", () => {
        const { node, setNode, mapDraft, dispose } = createRoot(
            (disposeRoot) => {
                const [nodeSignal, setNodeSignal] = createSignal<Node>({
                    kind: "field",
                    id: "city",
                    fieldType: "choice",
                    label: "City",
                    options: {
                        source: "map",
                        key: "/country",
                        map: { US: [{ value: "nyc", label: "New York" }] },
                    },
                } as unknown as Node);

                const keyedDraft = createKeyedDraft(
                    () => {
                        const info = readMapOptions(nodeSignal());
                        return `${nodeSignal().id}\0${info.key}\0${info.mapJson}`;
                    },
                    () => {
                        const info = readMapOptions(nodeSignal());
                        return { key: info.key, mapJson: info.mapJson };
                    },
                );

                return {
                    node: nodeSignal,
                    setNode: setNodeSignal,
                    mapDraft: keyedDraft,
                    dispose: disposeRoot,
                };
            },
        );

        try {
            expect(mapDraft.value().key).toBe("/country");

            mapDraft.setValue((cur) => ({
                ...cur,
                mapJson: '{"US":[{"value":"sf","label":"San Francisco"}]}',
            }));
            mapDraft.setDirty(true);
            flush();

            // Unrelated node update
            setNode({
                ...(node() as unknown as Record<string, unknown>),
                label: "Preferred City",
            } as unknown as Node);
            flush();

            expect(mapDraft.value().mapJson).toBe(
                '{"US":[{"value":"sf","label":"San Francisco"}]}',
            );
            expect(mapDraft.dirty()).toBe(true);

            // Actual map update resets draft
            setNode({
                ...(node() as unknown as Record<string, unknown>),
                options: {
                    source: "map",
                    key: "/region",
                    map: { EU: [{ value: "par", label: "Paris" }] },
                },
            } as unknown as Node);
            flush();

            expect(mapDraft.value().key).toBe("/region");
            expect(mapDraft.value().mapJson).toContain("Paris");
            expect(mapDraft.dirty()).toBe(false);
        } finally {
            dispose();
        }
    });
});
