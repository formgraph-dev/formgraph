import type { FormSchema } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import { createBuilderStore, createSchemaTextBridge } from "./index";

function initialSchema(): FormSchema {
    return {
        schemaVersion: "0.1",
        formId: "bridge-demo",
        title: "Bridge Demo",
        "x-preserve": 42,
        nodes: [
            {
                kind: "field",
                id: "name",
                fieldType: "text",
                label: "Name",
            },
        ],
    } as unknown as FormSchema;
}

describe("createSchemaTextBridge", () => {
    it("syncs store mutations to 2-space formatted JSON and parses valid edits back", () => {
        const store = createBuilderStore({
            initialSchema: initialSchema(),
        });
        const bridge = createSchemaTextBridge(store);

        expect(bridge.text.get()).toContain('"x-preserve": 42');
        expect(bridge.parseError.get()).toBeNull();

        store.insertNode([], "number");
        expect(bridge.text.get()).toContain('"id": "number1"');

        // Invalid JSON sets parseError & parseNotice without clobbering store.schema
        const prevCount = store.schema.get().nodes.length;
        expect(bridge.setText("{ bad json")).toBe(false);
        expect(bridge.parseError.get()).not.toBeNull();
        expect(bridge.parseNotice.get()?.code).toBe("JSON");
        expect(store.schema.get().nodes.length).toBe(prevCount);

        // Valid JSON updates store.schema and clears parseError
        const nextJson = JSON.stringify({
            schemaVersion: "0.1",
            formId: "bridge-demo",
            "x-preserve": 99,
            nodes: [
                {
                    kind: "field",
                    id: "updated",
                    fieldType: "text",
                    label: "Updated",
                },
            ],
        });
        expect(bridge.setText(nextJson)).toBe(true);
        expect(bridge.parseError.get()).toBeNull();
        expect(bridge.parseNotice.get()).toBeNull();
        expect(store.schema.get().nodes[0]!.id).toBe("updated");
        expect(
            (store.schema.get() as unknown as Record<string, unknown>)[
                "x-preserve"
            ],
        ).toBe(99);

        bridge.format();
        expect(bridge.text.get()).toContain('\n  "formId": "bridge-demo"');

        // Malformed or missing nodes are rejected before reaching the store
        expect(
            bridge.setText(
                JSON.stringify({
                    schemaVersion: "1.0",
                    formId: "bad",
                    nodes: [null],
                }),
            ),
        ).toBe(false);
        expect(bridge.setText(JSON.stringify({ formId: "missing" }))).toBe(
            false,
        );
        expect(bridge.parseError.get()).not.toBeNull();
        // format() preserves invalid text rather than overwriting it
        expect(bridge.setText('{"formId": broken')).toBe(false);
        expect(bridge.parseError.get()).not.toBeNull();
        bridge.format();
        expect(bridge.text.get()).toBe('{"formId": broken');
        expect(bridge.parseError.get()).not.toBeNull();

        // sync() restores text from store and clears parse error even when schema is unchanged
        store.replaceSchema(store.schema.get(), {
            recordHistory: true,
            resetSelection: true,
        });
        bridge.sync();
        expect(bridge.parseError.get()).toBeNull();
        expect(bridge.text.get()).toContain('"formId": "bridge-demo"');

        // Reordering JSON keys is preserved in the editor text and by format()
        const reorderedCompact = JSON.stringify({
            nodes: store.schema.get().nodes,
            formId: store.schema.get().formId,
            schemaVersion: store.schema.get().schemaVersion,
            "x-preserve": 99,
        });
        const reorderedFormatted = JSON.stringify(
            {
                nodes: store.schema.get().nodes,
                formId: store.schema.get().formId,
                schemaVersion: store.schema.get().schemaVersion,
                "x-preserve": 99,
            },
            null,
            2,
        );
        expect(bridge.setText(reorderedCompact)).toBe(true);
        expect(bridge.text.get()).toBe(reorderedCompact);
        bridge.format();
        expect(bridge.text.get()).toBe(reorderedFormatted);

        // Store remains intact and editable
        expect(store.insertNode([], "text").ok).toBe(true);

        // trailingNewline option appends a trailing newline
        const nlBridge = createSchemaTextBridge(store, {
            trailingNewline: true,
        });
        expect(nlBridge.text.get().endsWith("\n")).toBe(true);
        nlBridge.dispose();

        bridge.dispose();
        store.dispose();
    });
});
