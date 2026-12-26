import type { FormSchema } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    createFormEngine as createCoreEngine,
    createRegistry as createCoreRegistry,
} from "../core.js";
import { createFormEngine } from "../index.js";
import { assets } from "./assets.js";
import { drafts, type Snapshot } from "./drafts.js";
import { history } from "./history.js";

function makeSchema(version: FormSchema["schemaVersion"] = "1.0"): FormSchema {
    return {
        formId: "drafts-test",
        schemaVersion: version,
        structure: [
            {
                kind: "field",
                id: "title",
                fieldType: "text",
                defaultValue: "Initial",
            },
            { kind: "field", id: "notes", fieldType: "text", defaultValue: "" },
            {
                kind: "field",
                id: "attachment",
                fieldType: "asset",
                storeId: "mem",
            },
        ],
    };
}

describe("drafts plugin", () => {
    it("throws E_PLUGIN_MISSING on slim core without drafts plugin", () => {
        const engine = createCoreEngine({
            schema: {
                formId: "slim",
                schemaVersion: "1.0.0",
                structure: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        defaultValue: "",
                    },
                ],
            },
        });
        expect(() =>
            (engine as unknown as { snapshot: () => void }).snapshot(),
        ).toThrow(/E_PLUGIN_MISSING|not registered/);
        expect(() =>
            (engine as unknown as { restore: (s: unknown) => void }).restore(
                {},
            ),
        ).toThrow(/E_PLUGIN_MISSING|not registered/);
        engine.dispose();
    });

    it("snapshots and restores form state and clears history", async () => {
        const reg = createCoreRegistry()
            .plugin(assets)
            .plugin(history)
            .plugin(drafts)
            .assetStore("mem", {
                upload: async () => ({ ref: "ref-1" }),
            });
        const engine = createCoreEngine({
            schema: makeSchema(),
            registry: reg,
            plugins: { history: { coalesceMs: 0 } },
        });
        await engine.ready;

        engine.field("title").set("Draft Title");
        engine.field("notes").set("Draft Notes");
        engine.touch("title");

        const snap = engine.snapshot();
        expect(snap.formId).toBe("drafts-test");
        expect(snap.version).toBe("1.0");
        expect(snap.unsent).toContain("title");
        expect(snap.touched).toContain("title");

        engine.field("title").set("Modified Later");
        engine.field("notes").set("Changed");
        expect(engine.history.canUndo.get()).toBe(true);

        const res = await engine.restore(snap);
        expect(res.restored).toBe(true);
        expect(res.stale).toBe(false);
        expect(res.conflicts).toEqual([]);
        expect(res.droppedPaths).toEqual([]);
        expect(engine.field("title").get().value).toBe("Draft Title");
        expect(engine.field("notes").get().value).toBe("Draft Notes");
        expect(engine.history.canUndo.get()).toBe(false);

        engine.dispose();
    });

    it("drops non-ready assets in snapshot with W_SNAPSHOT_ASSET_DROPPED", async () => {
        const reg = createCoreRegistry()
            .plugin(assets)
            .plugin(drafts)
            .assetStore("mem", {
                upload: async () => ({ ref: "ref-1" }),
            });
        const engine = createCoreEngine({
            schema: makeSchema(),
            registry: reg,
        });
        await engine.ready;

        // Place an uploading asset item in current layer.
        engine.field("attachment").set({
            id: "a1",
            status: "uploading",
            progress: 0.5,
            name: "doc.pdf",
        });

        const snap = engine.snapshot();
        expect(snap.current["attachment"]).toBeUndefined();
        expect(
            engine.diagnostics.some(
                (d) => d.code === "W_SNAPSHOT_ASSET_DROPPED",
            ),
        ).toBe(true);

        engine.dispose();
    });

    it("rejects malformed and mismatched snapshots with E_SNAPSHOT_INVALID / E_SNAPSHOT_MISMATCH", async () => {
        const engine = createFormEngine({
            schema: {
                formId: "f1",
                schemaVersion: "1.0.0",
                structure: [
                    {
                        kind: "field",
                        id: "a",
                        fieldType: "text",
                        defaultValue: "",
                    },
                ],
            },
        });
        await engine.ready;

        await expect(
            engine.restore({ bad: true } as unknown as Snapshot),
        ).rejects.toMatchObject({ diagnostic: { code: "E_SNAPSHOT_INVALID" } });

        const validSnap = engine.snapshot();
        await expect(
            engine.restore({ ...validSnap, version: "2.0.0" }),
        ).rejects.toMatchObject({
            diagnostic: { code: "E_SNAPSHOT_MISMATCH" },
        });

        engine.dispose();
    });

    it("drops unknown paths with W_SNAPSHOT_PATH_DROPPED and handles stale policies", async () => {
        const engine = createFormEngine({
            schema: {
                formId: "stale-test",
                schemaVersion: "1.0.0",
                structure: [
                    {
                        kind: "field",
                        id: "title",
                        fieldType: "text",
                        defaultValue: "v1",
                    },
                    {
                        kind: "field",
                        id: "notes",
                        fieldType: "text",
                        defaultValue: "",
                    },
                ],
            },
        });
        await engine.ready;

        engine.field("title").set("My Draft");
        const snap = engine.snapshot();

        // Simulate unknown path in snapshot + server baseline advancing to "v2".
        const mutatedSnap: Snapshot = {
            ...snap,
            current: { ...snap.current, removedField: "ghost" },
        };
        engine.applyExternal([{ path: "title", value: "Server v2" }]);
        engine.resolveConflict("title", "external");

        // Default onStale: "conflict" records a conflict and drops unknown path.
        const conflictRes = await engine.restore(mutatedSnap);
        expect(conflictRes.stale).toBe(true);
        expect(conflictRes.droppedPaths).toContain("removedField");
        expect(conflictRes.conflicts).toContain("title");
        expect(
            engine.diagnostics.some(
                (d) => d.code === "W_SNAPSHOT_PATH_DROPPED",
            ),
        ).toBe(true);

        // onStale: "keep-draft" keeps draft value without recording conflicts.
        const keepRes = await engine.restore(snap, { onStale: "keep-draft" });
        expect(keepRes.stale).toBe(true);
        expect(keepRes.conflicts).toEqual([]);
        expect(engine.field("title").get().value).toBe("My Draft");

        // onStale: "drop" drops stale draft value so live baseline wins.
        const dropRes = await engine.restore(snap, { onStale: "drop" });
        expect(dropRes.stale).toBe(true);
        expect(dropRes.conflicts).toEqual([]);
        expect(engine.field("title").get().value).toBe("Server v2");

        engine.dispose();
    });

    it("rejects malformed nested snapshot fields with E_SNAPSHOT_INVALID and preserves live array rows on stale drop", async () => {
        const schema: FormSchema = {
            formId: "drafts-array-test",
            schemaVersion: "1.0.0",
            structure: [
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "field",
                        id: "item",
                        fieldType: "text",
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            values: { items: ["a"] },
        });
        await engine.ready;

        const snap = engine.snapshot();
        engine.array("items").append("b");
        const draftSnap = engine.snapshot();

        // Malformed nested baselineRows must throw E_SNAPSHOT_INVALID, not TypeError.
        const malformed = {
            ...snap,
            baselineRows: { items: { keys: "not-an-array" } },
        };
        let errCode: string | undefined;
        try {
            await engine.restore(malformed as unknown as typeof snap);
        } catch (err) {
            errCode = (err as { diagnostic?: { code?: string } })?.diagnostic
                ?.code;
        }
        expect(errCode).toBe("E_SNAPSHOT_INVALID");

        // Server updates baseline array; restoring draft with onStale: "drop" preserves live array and row keys.
        engine.reset({ items: ["server-1", "server-2", "server-3"] });
        const liveKeys = engine
            .array("items")
            .get()
            .rows.map((r) => r.key);

        const res = await engine.restore(draftSnap, { onStale: "drop" });
        expect(res.stale).toBe(true);
        expect(engine.array("items").get().rows.length).toBe(3);
        expect(
            engine
                .array("items")
                .get()
                .rows.map((r) => r.key),
        ).toEqual(liveKeys);

        // Restoring a snapshot after deleting a row onto the same unmodified engine must not falsely report stale/conflict.
        const engine2 = createFormEngine({
            schema: {
                formId: "drafts-array-clean-test",
                schemaVersion: "1.0.0",
                structure: [
                    {
                        kind: "field",
                        id: "title",
                        fieldType: "text",
                    },
                    {
                        kind: "array",
                        id: "items",
                        item: {
                            kind: "field",
                            id: "item",
                            fieldType: "text",
                        },
                    },
                ],
            },
            values: { title: "v1", items: ["a", "b"] },
        });
        await engine2.ready;
        engine2.array("items").remove(1);
        const delSnap = engine2.snapshot();
        const cleanRes = await engine2.restore(delSnap);
        expect(cleanRes.stale).toBe(false);
        expect(cleanRes.conflicts).toEqual([]);

        // Unmodified array in draft preserves live rows when live baseline grew.
        engine2.reset({ title: "v1", items: ["a"] });
        engine2.field("title").set("draft-title");
        const titleOnlySnap = engine2.snapshot();
        engine2.reset({ title: "v1", items: ["s1", "s2", "s3"] });
        await engine2.restore(titleOnlySnap);
        expect(engine2.field("title").get().value).toBe("draft-title");
        expect(engine2.array("items").get().rows.length).toBe(3);

        engine.dispose();
        engine2.dispose();
    });

    it("treats object-valued asset fields atomically, validates row topology, and prunes unknown array subfields", async () => {
        const schema: FormSchema = {
            formId: "drafts-object-array-test",
            schemaVersion: "1.0.0",
            structure: [
                {
                    kind: "field",
                    id: "doc",
                    fieldType: "asset",
                    storeId: "s3",
                },
                {
                    kind: "array",
                    id: "people",
                    item: {
                        kind: "group",
                        id: "person",
                        dataScope: true,
                        children: [
                            { kind: "field", id: "name", fieldType: "text" },
                        ],
                    },
                },
            ],
        };
        const reg = createCoreRegistry().assetStore("s3", {
            upload: async () => ({ ref: "s3://uploaded" }),
        });
        const engine = createFormEngine({
            schema,
            registry: reg,
            values: {
                doc: { id: "d1", status: "ready", ref: "s3://doc" },
                people: [{ name: "Ada" }],
            },
        });
        await engine.ready;

        engine
            .field("doc")
            .set({ id: "d2", status: "ready", ref: "s3://doc2" });
        const snap = engine.snapshot();

        // Atomic asset restore does not drop sub-keys like doc.id / doc.status.
        const engine2 = createFormEngine({ schema, registry: reg });
        await engine2.ready;
        const res = await engine2.restore(snap, { onStale: "keep-draft" });
        expect(res.droppedPaths).toEqual([]);
        expect(engine2.field("doc").get().value).toEqual({
            id: "d2",
            status: "ready",
            ref: "s3://doc2",
        });

        // Malformed row topology (mismatched row key count) throws E_SNAPSHOT_INVALID.
        const badSnap = {
            ...snap,
            current: { ...snap.current, people: [{ name: "Ada" }] },
            rows: { ...snap.rows, people: ["r1", "r2"] },
        };
        let errCode: string | undefined;
        try {
            await engine2.restore(badSnap);
        } catch (err) {
            errCode = (err as { diagnostic?: { code?: string } })?.diagnostic
                ?.code;
        }
        expect(errCode).toBe("E_SNAPSHOT_INVALID");

        // Unknown subfield inside an object array row is pruned with W_SNAPSHOT_PATH_DROPPED.
        const withExtra = {
            ...snap,
            current: {
                ...snap.current,
                people: [{ name: "Ada", legacyCol: 123 }],
            },
            rows: { ...snap.rows, people: ["r1"] },
        };
        const pruned = await engine2.restore(withExtra, {
            onStale: "keep-draft",
        });
        expect(pruned.droppedPaths).toContain("people[0].legacyCol");
        expect(
            (engine2.field("people[0]").get().value as Record<string, unknown>)
                ?.legacyCol,
        ).toBeUndefined();

        engine.dispose();
        engine2.dispose();
    });

    it("preserves multi-asset items, reconciles loadedBaselineRows for descendant revert, and stages dynamic-group schema off-store", async () => {
        // 1. multi-asset restore preserves asset object keys (id, status, ref).
        const multiSchema: FormSchema = {
            formId: "drafts-multi-asset",
            schemaVersion: "1.0",
            structure: [
                {
                    kind: "field",
                    id: "files",
                    fieldType: "multi-asset",
                    storeId: "s3",
                },
                {
                    kind: "array",
                    id: "people",
                    item: {
                        kind: "group",
                        id: "person",
                        dataScope: true,
                        children: [
                            { kind: "field", id: "name", fieldType: "text" },
                        ],
                    },
                },
            ],
        };
        const reg = createCoreRegistry().assetStore("s3", {
            upload: async () => ({ ref: "s3://uploaded" }),
        });
        const e1 = createFormEngine({
            schema: multiSchema,
            registry: reg,
            values: {
                files: [{ id: "f1", status: "ready", ref: "s3://f1" }],
                people: [{ name: "Ada" }, { name: "Grace" }],
            },
        });
        await e1.ready;

        e1.field("files").set([
            { id: "f1", status: "ready", ref: "s3://f1" },
            { id: "f2", status: "ready", ref: "s3://f2" },
        ]);
        e1.array("people").move(0, 1);
        e1.field("people[0].name").set("Grace Hopper");
        const snap = e1.snapshot();

        // Reload the same baseline in a fresh engine, restore draft, and revert a reordered cell.
        const e2 = createFormEngine({
            schema: multiSchema,
            registry: reg,
            values: {
                files: [{ id: "f1", status: "ready", ref: "s3://f1" }],
                people: [{ name: "Ada" }, { name: "Grace" }],
            },
        });
        await e2.ready;
        const res = await e2.restore(snap, { onStale: "keep-draft" });
        expect(res.droppedPaths).toEqual([]);
        expect(e2.field("files").get().value).toEqual([
            { id: "f1", status: "ready", ref: "s3://f1" },
            { id: "f2", status: "ready", ref: "s3://f2" },
        ]);
        e2.revert("people[0].name");
        expect(e2.field("people[0].name").get().value).toBe("Grace");
        e1.dispose();
        e2.dispose();

        // 2. Delayed dynamic-group schema load keeps live state untouched until commit.
        let resolveLoad!: (nodes: FormSchema["structure"]) => void;
        let loadStarted = false;
        const dgReg = createCoreRegistry().schemaSource(
            "branch",
            ({ discriminator }) => {
                if (discriminator === "b") {
                    loadStarted = true;
                    return new Promise((resolve) => {
                        resolveLoad = resolve;
                    });
                }
                return [{ kind: "field", id: "aField", fieldType: "text" }];
            },
        );
        const dgSchema: FormSchema = {
            formId: "drafts-dg-atomic",
            schemaVersion: "1.0",
            structure: [
                { kind: "field", id: "kind", fieldType: "text" },
                {
                    kind: "dynamic-group",
                    id: "details",
                    dataScope: true,
                    discriminator: "/kind",
                    schemaSourceId: "branch",
                },
            ],
        };
        const d1 = createFormEngine({
            schema: dgSchema,
            registry: dgReg,
            values: { kind: "a", details: { aField: "live-a" } },
        });
        await d1.ready;

        const baseSnap = d1.snapshot();
        const bDraft = {
            ...baseSnap,
            current: { kind: "b", details: { bField: "draft-b" } },
        };

        const restorePromise = d1.restore(bDraft, { onStale: "keep-draft" });
        await Promise.resolve();
        expect(loadStarted).toBe(true);
        // Live store must still hold "a" while the delayed schema load is pending!
        expect(d1.field("kind").get().value).toBe("a");
        expect(d1.field("details.aField").get().value).toBe("live-a");

        resolveLoad([{ kind: "field", id: "bField", fieldType: "text" }]);
        const dgRes = await restorePromise;
        expect(dgRes.restored).toBe(true);
        expect(dgRes.droppedPaths).toEqual([]);
        expect(d1.field("kind").get().value).toBe("b");
        expect(d1.field("details.bField").get().value).toBe("draft-b");
        d1.dispose();
    });
});
