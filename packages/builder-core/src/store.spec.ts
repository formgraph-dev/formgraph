import type { FormSchema } from "@formgraph/schema";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
    createBuilderStore,
    createSchemaTextBridge,
    defineBuilderAction,
    defineBuilderPlugin,
    fieldDraftToNode,
    hasComplexVisibleCondition,
    insertNode,
    nodeToFieldDraft,
    type FieldNode,
    type NodePath,
} from "./index";

function sampleSchema(): FormSchema {
    return {
        schemaVersion: "1.0",
        formId: "signup",
        title: "Sign Up",
        nodes: [
            {
                kind: "field",
                id: "email",
                fieldType: "text",
                label: "Email",
            },
        ],
    };
}

describe("createBuilderStore & strongly-typed plugins", () => {
    it("supports built-in mutations, selection, validation, undo/redo, and dirty tracking", () => {
        const store = createBuilderStore({
            initialSchema: sampleSchema(),
        });

        expect(store.dirty.get()).toBe(false);
        expect(store.canUndo.get()).toBe(false);
        expect(store.canRedo.get()).toBe(false);
        expect(store.validation.get().ok).toBe(true);

        const changes: number[] = [];
        const unsub = store.schema.subscribe(() => {
            changes.push(store.schema.get().nodes.length);
        });

        const ins = store.insertNode([], "number");
        expect(ins.ok).toBe(true);
        expect(store.schema.get().nodes.length).toBe(2);
        expect(store.selectedPath.get()).toEqual(["number1"]);
        expect(store.selectedNode.get()?.id).toBe("number1");
        expect(store.dirty.get()).toBe(true);
        expect(store.canUndo.get()).toBe(true);
        expect(changes).toEqual([2]);

        expect(store.undo()).toBe(true);
        expect(store.schema.get().nodes.length).toBe(1);
        expect(store.canUndo.get()).toBe(false);
        expect(store.canRedo.get()).toBe(true);
        expect(store.dirty.get()).toBe(false);

        expect(store.redo()).toBe(true);
        expect(store.schema.get().nodes.length).toBe(2);
        expect(store.dirty.get()).toBe(true);

        store.markClean();
        expect(store.dirty.get()).toBe(false);

        unsub();
        store.dispose();
    });

    it("infers custom template kinds, bound actions, plugin state, and command guards", () => {
        const addAddressBlock = defineBuilderAction({
            name: "address/add-block",
            execute: (ctx, payload: { readonly parentPath: NodePath }) => {
                const res = insertNode(ctx.schema, payload.parentPath, "group");
                if (!res) {
                    return { ok: false, reason: "invalid-target" };
                }
                return {
                    ok: true,
                    schema: res.schema,
                    activePath: res.insertedPath,
                    meta: {
                        createdId:
                            res.insertedPath[res.insertedPath.length - 1]!,
                    },
                };
            },
        });

        const addressPlugin = defineBuilderPlugin({
            id: "address",
            templates: [
                {
                    kind: "address-card",
                    label: "Address Card",
                    create: ({ existingIds }) =>
                        ({
                            kind: "group",
                            id: existingIds.includes("address")
                                ? "address2"
                                : "address",
                            label: "Address",
                            nodes: [],
                        }) as unknown as FormSchema["nodes"][number],
                },
            ],
            actions: {
                addAddressBlock,
            },
            initialState: { insertedCount: 0 },
            setup: ({ setState }) => ({
                beforeCommand: ({ event }) => {
                    if (
                        event.type === "deleteNode" &&
                        event.nodePath.length === 1 &&
                        event.nodePath[0] === "email"
                    ) {
                        return {
                            ok: false,
                            reason: "blocked-by-guard",
                            message: "Email field is locked",
                        };
                    }
                    return undefined;
                },
                afterCommand: ({ event }) => {
                    if (event.type === "insertNode") {
                        setState((s) => ({
                            insertedCount: s.insertedCount + 1,
                        }));
                    }
                },
                api: {
                    resetCount() {
                        setState({ insertedCount: 0 });
                    },
                },
            }),
        });

        const store = createBuilderStore({
            initialSchema: sampleSchema(),
            plugins: [addressPlugin],
        });

        // Custom template kind is accepted by insertNode
        const cardRes = store.insertNode([], "address-card");
        expect(cardRes.ok).toBe(true);
        expect(store.plugins.address.state.get().insertedCount).toBe(1);

        // Bound custom action with strongly typed payload and meta
        const blockRes = store.actions.addAddressBlock({ parentPath: [] });
        expect(blockRes).toEqual({
            ok: true,
            activePath: ["section1"],
            meta: { createdId: "section1" },
        });
        if (blockRes.ok) {
            expectTypeOf(blockRes.meta).toEqualTypeOf<{ createdId: string }>();
        }

        // Guard blocks deleting locked email node
        const delRes = store.deleteNode(["email"]);
        expect(delRes).toEqual({
            ok: false,
            reason: "blocked-by-guard",
            message: "Email field is locked",
        });

        // Plugin API works
        store.plugins.address.api.resetCount();
        expect(store.plugins.address.state.get().insertedCount).toBe(0);

        // SchemaTextBridge accepts plugin-augmented store (variance check)
        const bridge = createSchemaTextBridge(store);
        expect(bridge.parseError.get()).toBeNull();
        expect(bridge.text.get()).toContain('"address"');
        bridge.dispose();

        store.dispose();
    });

    it("runs plugin onValidate hooks, clears redo on unrecorded replaceSchema, and preserves __proto__ as own key for validation", () => {
        const validatorPlugin = defineBuilderPlugin({
            id: "custom-lint",
            setup() {
                return {
                    onValidate({ state }) {
                        if (state.nodes.length < 2) {
                            return [
                                {
                                    code: "E_CUSTOM_MIN_NODES",
                                    message: "At least 2 nodes required",
                                    phase: "validate-input",
                                } as never,
                            ];
                        }
                        return [];
                    },
                };
            },
        });

        const store = createBuilderStore({
            initialSchema: sampleSchema(),
            plugins: [validatorPlugin],
        });

        expect(store.validation.get().ok).toBe(false);
        expect(
            store.validation
                .get()
                .diagnostics.some(
                    (d) => (d.code as string) === "E_CUSTOM_MIN_NODES",
                ),
        ).toBe(true);

        store.insertNode([], "text");
        expect(store.validation.get().ok).toBe(true);

        // Undo then unrecorded replaceSchema clears redo stack
        expect(store.undo()).toBe(true);
        expect(store.canRedo.get()).toBe(true);
        store.replaceSchema(
            { ...sampleSchema(), title: "Replaced" },
            { recordHistory: false },
        );
        expect(store.canRedo.get()).toBe(false);
        expect(store.redo()).toBe(false);
        expect(store.state.get().title).toBe("Replaced");

        // __proto__ is not applied to prototype during deepClone
        const evil = JSON.parse(
            '{"schemaVersion":"1.0","formId":"p","__proto__":{"title":"evil"},"nodes":[]}',
        ) as FormSchema;
        store.replaceSchema(evil);
        expect(store.state.get().title).toBe("");
        expect(
            store.validation
                .get()
                .diagnostics.some((d) => d.code === "E_RESERVED_KEY"),
        ).toBe(true);

        store.dispose();

        // Plugin that mutates schema in setup coexists with onValidate without reverting
        const seedAction = defineBuilderAction({
            name: "seed",
            execute({ schema }) {
                const inserted = insertNode(schema, [], "number");
                if (!inserted) return { ok: false, reason: "invalid-target" };
                return {
                    ok: true,
                    schema: inserted.schema,
                    activePath: inserted.insertedPath,
                };
            },
        });
        const setupAndValidatePlugin = defineBuilderPlugin({
            id: "setup-and-validate",
            setup({ runAction }) {
                runAction(seedAction, undefined);
                return {
                    onValidate() {
                        return [];
                    },
                };
            },
        });
        const seededStore = createBuilderStore({
            initialSchema: sampleSchema(),
            plugins: [setupAndValidatePlugin],
        });
        expect(seededStore.state.get().nodes.map((n) => n.id)).toEqual([
            "email",
            "number1",
        ]);
        expect(seededStore.dirty.get()).toBe(true);
        seededStore.dispose();
    });

    it("coalesces rapid typing edits when historyCoalesceMs is set and preserves redo on no-op edits", () => {
        const store = createBuilderStore({
            initialSchema: sampleSchema(),
            historyLimit: 50,
            historyCoalesceMs: 500,
        });

        store.insertNode([], "text");
        for (let i = 1; i <= 10; i += 1) {
            store.updateFormMetadata({ title: `Title ${i}` });
        }
        expect(store.schema.get().title).toBe("Title 10");

        // All 10 rapid metadata edits coalesce into 1 undo step
        expect(store.undo()).toBe(true);
        expect(store.schema.get().title).toBe("Sign Up");
        expect(store.canRedo.get()).toBe(true);

        // No-op update does not clear redo stack or push undo history
        const currentEmail = store.schema.get().nodes[0]!;
        expect(store.updateNode(["email"], currentEmail).ok).toBe(true);
        expect(store.canRedo.get()).toBe(true);

        // Redo restores the coalesced title
        expect(store.redo()).toBe(true);
        expect(store.schema.get().title).toBe("Title 10");

        // Undo twice returns cleanly to initial schema (before insertNode)
        expect(store.undo()).toBe(true);
        expect(store.undo()).toBe(true);
        expect(store.state.get().nodes.map((n) => n.id)).toEqual(["email"]);
        expect(store.canUndo.get()).toBe(false);

        // Consecutive node ID renames also coalesce into 1 undo step
        store.updateNode(["email"], (node) => ({ ...node, id: "e" }));
        store.updateNode(["e"], (node) => ({ ...node, id: "em" }));
        store.updateNode(["em"], (node) => ({ ...node, id: "emailAddr" }));
        expect(store.state.get().nodes[0]!.id).toBe("emailAddr");
        expect(store.undo()).toBe(true);
        expect(store.state.get().nodes[0]!.id).toBe("email");
        expect(store.canUndo.get()).toBe(false);

        store.dispose();
    });

    it("ends coalescing on coalesce: false, markClean(), and replaceSchema({ markClean: true })", () => {
        const store = createBuilderStore({
            initialSchema: sampleSchema(),
            historyLimit: 50,
            historyCoalesceMs: 500,
        });

        // Rapid replaceSchema edits coalesce
        store.replaceSchema({ ...sampleSchema(), title: "JSON 1" });
        store.replaceSchema({ ...sampleSchema(), title: "JSON 2" });
        // Explicit history boundary (e.g. Reset) does not coalesce with preceding or following edits
        store.replaceSchema(
            { ...sampleSchema(), title: "Reset" },
            { recordHistory: true, resetSelection: true, coalesce: false },
        );
        store.replaceSchema({ ...sampleSchema(), title: "After Reset" });

        expect(store.undo()).toBe(true);
        expect(store.schema.get().title).toBe("Reset");
        expect(store.undo()).toBe(true);
        expect(store.schema.get().title).toBe("JSON 2");
        expect(store.undo()).toBe(true);
        expect(store.schema.get().title).toBe("Sign Up");

        // markClean() ends the coalescing run so Undo restores the clean snapshot
        store.updateFormMetadata({ title: "B" });
        store.markClean();
        expect(store.dirty.get()).toBe(false);
        store.updateFormMetadata({ title: "C" });
        expect(store.dirty.get()).toBe(true);
        expect(store.undo()).toBe(true);
        expect(store.schema.get().title).toBe("B");
        expect(store.dirty.get()).toBe(false);

        // replaceSchema with markClean: true also ends the coalescing run
        store.replaceSchema(
            { ...sampleSchema(), title: "Saved" },
            { markClean: true },
        );
        expect(store.dirty.get()).toBe(false);
        store.replaceSchema({ ...sampleSchema(), title: "After Saved" });
        expect(store.undo()).toBe(true);
        expect(store.schema.get().title).toBe("Saved");
        expect(store.dirty.get()).toBe(false);

        store.dispose();
    });

    it("keeps undo/redo history and dirty state intact if a plugin onValidate hook throws", () => {
        let shouldThrow = false;
        const flakyPlugin = defineBuilderPlugin({
            id: "flaky-validate",
            setup() {
                return {
                    onValidate() {
                        if (shouldThrow) {
                            throw new Error("validate boom");
                        }
                        return [];
                    },
                };
            },
        });

        const store = createBuilderStore({
            initialSchema: sampleSchema(),
            plugins: [flakyPlugin],
        });

        store.updateFormMetadata({ title: "Step 1" });
        store.updateFormMetadata({ title: "Step 2" });
        expect(store.undo()).toBe(true);
        expect(store.schema.get().title).toBe("Step 1");
        expect(store.canUndo.get()).toBe(true);
        expect(store.canRedo.get()).toBe(true);

        // Throwing during commitMutation must not clear redo or push extra undo
        shouldThrow = true;
        expect(() => store.updateFormMetadata({ title: "Step 3" })).toThrow(
            "validate boom",
        );
        expect(store.schema.get().title).toBe("Step 1");
        expect(store.canUndo.get()).toBe(true);
        expect(store.canRedo.get()).toBe(true);

        // Throwing during undo/redo must not desync stacks
        expect(() => store.undo()).toThrow("validate boom");
        expect(() => store.redo()).toThrow("validate boom");
        shouldThrow = false;

        expect(store.redo()).toBe(true);
        expect(store.schema.get().title).toBe("Step 2");
        expect(store.undo()).toBe(true);
        expect(store.schema.get().title).toBe("Step 1");
        expect(store.undo()).toBe(true);
        expect(store.schema.get().title).toBe("Sign Up");
        expect(store.canUndo.get()).toBe(false);

        store.dispose();
    });

    it("enforces template canInsert guards across insertNode, dropOnContainer, and dropOnNode, and preserves meta", () => {
        const metaToken = { customBadge: "ROOT" } as const;
        const rootOnlyPlugin = defineBuilderPlugin({
            id: "root-only",
            templates: [
                {
                    kind: "root-banner",
                    label: "Root Banner",
                    description: "Allowed only at root level",
                    category: "content",
                    meta: metaToken,
                    canInsert: ({ parentPath }) => parentPath.length === 0,
                    create: ({ existingIds }) =>
                        ({
                            kind: "content",
                            id: existingIds.includes("banner")
                                ? "banner2"
                                : "banner",
                            label: "Banner",
                            description: "Top-level notice",
                        }) as unknown as FormSchema["nodes"][number],
                },
            ],
        });

        const store = createBuilderStore({
            initialSchema: {
                ...sampleSchema(),
                nodes: [
                    {
                        kind: "group",
                        id: "sec1",
                        label: "Section 1",
                        nodes: [
                            {
                                kind: "field",
                                id: "inner",
                                fieldType: "text",
                                label: "Inner",
                            },
                        ],
                    },
                ],
            },
            plugins: [rootOnlyPlugin],
        });

        const tpl = store.catalog.get("root-banner");
        expect(tpl?.description).toBe("Allowed only at root level");
        expect(tpl?.meta).toBe(metaToken);

        // Allowed at root
        expect(store.insertNode([], "root-banner").ok).toBe(true);

        // Blocked inside a group via insertNode, dropOnContainer, and dropOnNode
        const nestedInsert = store.insertNode(["sec1"], "root-banner");
        expect(nestedInsert).toMatchObject({
            ok: false,
            reason: "blocked-by-guard",
        });

        const nestedDropContainer = store.dropOnContainer(["sec1"], {
            kind: "palette",
            addKind: "root-banner",
        });
        expect(nestedDropContainer).toMatchObject({
            ok: false,
            reason: "blocked-by-guard",
        });

        const nestedDropNode = store.dropOnNode(["sec1"], "inner", "after", {
            kind: "palette",
            addKind: "root-banner",
        });
        expect(nestedDropNode).toMatchObject({
            ok: false,
            reason: "blocked-by-guard",
        });

        store.dispose();
    });

    it("detects complex visible conditions and preserves LocalizableString labels on draft round-trip", () => {
        const complexNode = {
            kind: "field",
            id: "notes",
            fieldType: "text",
            label: { en: "Notes", fr: "Remarques" },
            conditions: {
                visible: {
                    lang: "json-logic",
                    expr: {
                        and: [
                            { "==": [{ var: "a" }, true] },
                            { ">": [{ var: "b" }, 5] },
                        ],
                    },
                },
            },
        } as unknown as FieldNode;

        expect(hasComplexVisibleCondition(complexNode)).toBe(true);

        const draft = nodeToFieldDraft(complexNode);
        const updated = fieldDraftToNode(
            { ...draft, required: true },
            complexNode,
        );
        expect(updated.label).toEqual({ en: "Notes", fr: "Remarques" });
        expect(hasComplexVisibleCondition(updated)).toBe(true);

        const simpleNode = {
            kind: "field",
            id: "simple",
            fieldType: "text",
            conditions: {
                visible: {
                    lang: "json-logic",
                    expr: { "==": [{ var: "flag" }, true] },
                },
            },
        } as unknown as FieldNode;
        expect(hasComplexVisibleCondition(simpleNode)).toBe(false);
    });
});
