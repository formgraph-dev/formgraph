import { asDataPath, type FormSchema } from "@formgraph/schema";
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
            rows: { ...snap.rows, people: ["#k1"] },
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

    it("preserves loadedBaselineRows order when reconciling different row keys after an acknowledged reorder", async () => {
        const schema: FormSchema = {
            formId: "drafts-ack-reorder-keys",
            schemaVersion: "1.0",
            submission: { targetId: "ack" },
            structure: [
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
        const submitReg = createCoreRegistry().submitTarget(
            "ack",
            async () => ({
                ok: true as const,
            }),
        );

        // Engine 1: load [Ada, Grace], reorder to [Grace, Ada], acknowledge reorder, edit Grace, snapshot.
        const e1 = createFormEngine({
            schema,
            registry: submitReg,
            values: { people: [{ name: "Ada" }, { name: "Grace" }] },
        });
        await e1.ready;
        e1.array("people").move(0, 1);
        await e1.submit();
        e1.field("people[0].name").set("Grace Hopper");
        e1.field("people[1].name").set("Ada Lovelace");
        const draft = e1.snapshot();

        // Engine 2: shift row-key allocator so its keys differ from e1's keys before loading & acknowledging reorder.
        const e2 = createFormEngine({
            schema,
            registry: submitReg,
            values: {
                people: [
                    { name: "Shift1" },
                    { name: "Shift2" },
                    { name: "Shift3" },
                ],
            },
        });
        await e2.ready;
        await e2.reload({
            entity: { people: [{ name: "Ada" }, { name: "Grace" }] },
            policy: "replace",
        });
        e2.array("people").move(0, 1);
        await e2.submit();

        // Confirm e2 has distinct live row keys from the draft before restore.
        expect(
            e2
                .array("people")
                .get()
                .rows.map((r) => r.key),
        ).not.toEqual(draft.rows[asDataPath("people")]);

        const res = await e2.restore(draft, { onStale: "keep-draft" });
        expect(res.restored).toBe(true);
        // Reverting people[0].name (Grace) must restore Grace's loaded baseline, not Ada's.
        e2.revert("people[0].name");
        expect(e2.field("people[0].name").get().value).toBe("Grace");
        e2.revert("people[1].name");
        expect(e2.field("people[1].name").get().value).toBe("Ada");

        e1.dispose();
        e2.dispose();
    });

    it("invalidates snapshot caches before subscriber reads and refreshes dependent options on draft restore", async () => {
        const providerCalls: unknown[] = [];
        const optSchema: FormSchema = {
            formId: "drafts-options-sub",
            schemaVersion: "1.0",
            structure: [
                { kind: "field", id: "country", fieldType: "text" },
                {
                    kind: "field",
                    id: "region",
                    fieldType: "choice",
                    options: {
                        source: "provider",
                        providerId: "regions",
                        trigger: "mount",
                        dependsOn: ["/country"],
                    },
                },
            ],
        };
        const optReg = createCoreRegistry().provider("regions", (req) => {
            const country = (req as { deps?: Record<string, unknown> }).deps?.[
                "/country"
            ];
            providerCalls.push(country);
            return country === "CA"
                ? [{ value: "ON", label: "Ontario" }]
                : [{ value: "NY", label: "New York" }];
        });
        const engine = createFormEngine({
            schema: optSchema,
            registry: optReg,
            values: { country: "US", region: "NY" },
        });
        await engine.ready;
        engine.field("country").set("CA");
        engine.field("region").set("ON");
        const draft = engine.snapshot();

        // Reset back to US and subscribe before restoring draft.
        engine.field("country").set("US");
        engine.field("region").set("NY");
        await Promise.resolve();
        providerCalls.length = 0;

        const observedCountryInSub: unknown[] = [];
        const observedRegionOptsInSub: (readonly unknown[])[] = [];
        const observedCountryInOptsSub: unknown[] = [];
        // Prime field & options caches so a missing invalidation would serve stale "US"/"NY".
        expect(engine.field("country").get().value).toBe("US");
        expect(
            engine
                .field("region")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["NY"]);
        const unsubCountry = engine.field("country").subscribe(() => {
            observedCountryInSub.push(engine.field("country").get().value);
        });
        const unsubRegionOpts = engine
            .field("region")
            .options!.subscribe(() => {
                observedCountryInOptsSub.push(
                    engine.field("country").get().value,
                );
                observedRegionOptsInSub.push(
                    engine
                        .field("region")
                        .options!.get()
                        .items.map((o) => o.value),
                );
            });

        await engine.restore(draft, { onStale: "keep-draft" });
        await Promise.resolve();

        expect(observedCountryInSub.length).toBeGreaterThan(0);
        expect(observedCountryInSub.every((v) => v === "CA")).toBe(true);
        expect(observedCountryInOptsSub.length).toBeGreaterThan(0);
        expect(observedCountryInOptsSub.every((v) => v === "CA")).toBe(true);
        expect(observedRegionOptsInSub).toContainEqual(["ON"]);
        expect(providerCalls).toContain("CA");
        expect(
            engine
                .field("region")
                .options!.get()
                .items.map((o) => o.value),
        ).toEqual(["ON"]);
        expect(engine.field("region").get().value).toBe("ON");
        expect(engine.field("region").get().errors).toEqual([]);
        unsubCountry();
        unsubRegionOpts();
        engine.dispose();
    });

    it("rejects snapshots with missing rows entries or inconsistent baselineRows topology", async () => {
        const schema: FormSchema = {
            formId: "drafts-row-topology",
            schemaVersion: "1.0",
            structure: [
                {
                    kind: "array",
                    id: "items",
                    item: { kind: "field", id: "label", fieldType: "text" },
                },
            ],
        };
        const engine = createFormEngine({
            schema,
            values: { items: ["a"] },
        });
        await engine.ready;
        engine.field("items[0]").set("b");
        const snap = engine.snapshot();

        // Missing `rows` entry for an array present in `current`.
        const missingRows: Snapshot = {
            ...snap,
            rows: {},
        };
        await expect(
            engine.restore(missingRows, { onStale: "keep-draft" }),
        ).rejects.toMatchObject({ diagnostic: { code: "E_SNAPSHOT_INVALID" } });

        // Mismatched `baselineRows` length vs `base` array length.
        const badBaselineRows: Snapshot = {
            ...snap,
            baselineRows: {
                [asDataPath("items")]: {
                    keys: [
                        snap.rows[asDataPath("items")]![0]!,
                        "#k999" as never,
                    ],
                },
            },
        };
        await expect(
            engine.restore(badBaselineRows, { onStale: "keep-draft" }),
        ).rejects.toMatchObject({ diagnostic: { code: "E_SNAPSHOT_INVALID" } });

        // Missing `baselineRows` entry for an array present in `base`.
        const missingBaselineRows: Snapshot = {
            ...snap,
            base: { items: ["a"] },
            baselineRows: {},
        };
        await expect(
            engine.restore(missingBaselineRows, { onStale: "keep-draft" }),
        ).rejects.toMatchObject({ diagnostic: { code: "E_SNAPSHOT_INVALID" } });

        engine.dispose();

        // Array-of-arrays missing inner row keys is rejected, while null array value round-trips cleanly.
        const matrixSchema: FormSchema = {
            formId: "drafts-matrix-and-null",
            schemaVersion: "1.0",
            structure: [
                {
                    kind: "array",
                    id: "matrix",
                    item: {
                        kind: "array",
                        id: "row",
                        item: { kind: "field", id: "cell", fieldType: "text" },
                    },
                },
                {
                    kind: "array",
                    id: "nullableItems",
                    item: { kind: "field", id: "item", fieldType: "text" },
                },
            ],
        };
        const matrixEngine = createFormEngine({
            schema: matrixSchema,
            values: { matrix: [["a", "b"]], nullableItems: null },
        });
        await matrixEngine.ready;
        matrixEngine.field("matrix[0][0]").set("x");
        const validSnap = matrixEngine.snapshot();
        await expect(
            matrixEngine.restore(validSnap, { onStale: "keep-draft" }),
        ).resolves.toMatchObject({ restored: true });

        const { [asDataPath("matrix[0]")]: _omitted, ...rowsWithoutInner } =
            validSnap.rows;
        await expect(
            matrixEngine.restore(
                { ...validSnap, rows: rowsWithoutInner },
                { onStale: "keep-draft" },
            ),
        ).rejects.toMatchObject({ diagnostic: { code: "E_SNAPSHOT_INVALID" } });

        const {
            [asDataPath("matrix[0]")]: _omittedBase,
            ...baseRowsWithoutInner
        } = validSnap.baselineRows;
        await expect(
            matrixEngine.restore(
                { ...validSnap, baselineRows: baseRowsWithoutInner },
                { onStale: "keep-draft" },
            ),
        ).rejects.toMatchObject({ diagnostic: { code: "E_SNAPSHOT_INVALID" } });

        // Reject malformed RowKey tokens (must match /^#k[1-9]\d*$/).
        await expect(
            matrixEngine.restore(
                {
                    ...validSnap,
                    rows: {
                        ...validSnap.rows,
                        [asDataPath("matrix")]: [
                            "r1" as unknown as `#k${number}`,
                        ],
                    },
                },
                { onStale: "keep-draft" },
            ),
        ).rejects.toMatchObject({ diagnostic: { code: "E_SNAPSHOT_INVALID" } });
        matrixEngine.dispose();
    });

    it("guards superseded/busy restores, excludes atomic multi-asset rows, preserves reordered row baselines, and accepts explicit C with plugins", async () => {
        // 1. Explicit <C> type argument preserves plugins option.
        const typedEngine = createFormEngine<{ name: string }>({
            schema: {
                formId: "typed-opts",
                schemaVersion: "1.0",
                structure: [{ kind: "field", id: "name", fieldType: "text" }],
            },
            plugins: { wizard: false },
        });
        await typedEngine.ready;
        expect(() =>
            (typedEngine as unknown as { wizard: () => void }).wizard(),
        ).toThrow();
        typedEngine.dispose();

        // 2. Shared-key reordered array restore keeps each row's baseline on reset.
        const arrSchema: FormSchema = {
            formId: "reordered-rows",
            schemaVersion: "1.0",
            structure: [
                {
                    kind: "array",
                    id: "items",
                    item: { kind: "field", id: "item", fieldType: "text" },
                },
            ],
        };
        const arrEngine = createFormEngine({
            schema: arrSchema,
            values: { items: ["alpha", "beta"] },
        });
        await arrEngine.ready;
        arrEngine.field("items[0]").set("alpha-edited");
        const draftSnap = arrEngine.snapshot();
        // Reorder live baseline so #k2 ("beta") comes first, #k1 ("alpha") second.
        arrEngine.array("items").move(0, 1);
        await arrEngine.restore(draftSnap, { onStale: "keep-draft" });
        expect(arrEngine.field("items[0]").get().value).toBe("alpha-edited");
        arrEngine.revert("items[0]");
        // Must revert to its own baseline ("alpha"), never to another row ("beta").
        expect(arrEngine.field("items[0]").get().value).toBe("alpha");
        arrEngine.dispose();

        // 3. Superseded restore during async dynamic-group staging throws E_SUPERSEDED.
        let resolveSrc!: (nodes: FormSchema["structure"]) => void;
        const reg = createCoreRegistry().schemaSource(
            "slow-dg",
            () =>
                new Promise((resolve) => {
                    resolveSrc = resolve;
                }),
        );
        const dgSchema: FormSchema = {
            formId: "superseded-dg",
            schemaVersion: "1.0",
            structure: [
                { kind: "field", id: "kind", fieldType: "text" },
                { kind: "field", id: "note", fieldType: "text" },
                {
                    kind: "dynamic-group",
                    id: "details",
                    discriminator: "/kind",
                    schemaSourceId: "slow-dg",
                },
            ],
        };
        const dgEngine = createFormEngine({
            schema: dgSchema,
            registry: reg,
            values: { kind: "", note: "v0" },
        });
        await dgEngine.ready;
        const baseSnap = dgEngine.snapshot();
        const stagedSnap = {
            ...baseSnap,
            current: { ...baseSnap.current, kind: "card", note: "from-draft" },
        };
        const pendingRestore = dgEngine.restore(stagedSnap, {
            onStale: "keep-draft",
        });
        await Promise.resolve();
        // Live edit arrives while dynamic-group staging is in flight.
        dgEngine.field("note").set("newer-live-edit");
        resolveSrc([{ kind: "field", id: "last4", fieldType: "text" }]);
        await expect(pendingRestore).rejects.toMatchObject({
            diagnostic: { code: "E_SUPERSEDED" },
        });
        expect(dgEngine.field("note").get().value).toBe("newer-live-edit");
        dgEngine.dispose();

        // 4. Pending reload started while restore is staging supersedes the restore.
        let resolveDg2!: (nodes: FormSchema["structure"]) => void;
        let resolveReload!: (entity: Record<string, string>) => void;
        let entityCalls = 0;
        const reloadReg = createCoreRegistry()
            .schemaSource(
                "slow-dg-reload",
                () =>
                    new Promise((resolve) => {
                        resolveDg2 = resolve;
                    }),
            )
            .entitySource("deferred-entity", () => {
                entityCalls += 1;
                if (entityCalls === 1) {
                    return { kind: "", note: "initial" };
                }
                return new Promise<Record<string, string>>((resolve) => {
                    resolveReload = resolve;
                });
            });
        const reloadEngine = createFormEngine({
            schema: {
                formId: "reload-supersedes-restore",
                schemaVersion: "1.0",
                load: { entitySourceId: "deferred-entity", paramKey: "id" },
                structure: [
                    { kind: "field", id: "kind", fieldType: "text" },
                    { kind: "field", id: "note", fieldType: "text" },
                    {
                        kind: "dynamic-group",
                        id: "details",
                        discriminator: "/kind",
                        schemaSourceId: "slow-dg-reload",
                    },
                ],
            },
            registry: reloadReg,
            context: { id: "1" },
        });
        await reloadEngine.ready;
        const reloadBaseSnap = reloadEngine.snapshot();
        const reloadRestore = reloadEngine.restore(
            {
                ...reloadBaseSnap,
                current: {
                    ...reloadBaseSnap.current,
                    kind: "card",
                    note: "stale-draft",
                },
            },
            { onStale: "keep-draft" },
        );
        await Promise.resolve();
        // Start reload while restore is still awaiting dynamic-group staging,
        // and leave the reload entity source unresolved until after staging finishes.
        const pendingReload = reloadEngine.reload();
        resolveDg2([{ kind: "field", id: "last4", fieldType: "text" }]);
        await expect(reloadRestore).rejects.toMatchObject({
            diagnostic: { code: "E_SUPERSEDED" },
        });
        resolveReload({ kind: "", note: "reloaded-value" });
        await pendingReload;
        expect(reloadEngine.field("note").get().value).toBe("reloaded-value");

        // 4b. Reload started synchronously immediately after restore() (before
        //     `await ctx.engine.ready` resumes) also supersedes the older restore.
        let resolveImmediateReload!: (entity: Record<string, string>) => void;
        const immReg = createCoreRegistry().entitySource("deferred-imm", () => {
            if (immCalls++ === 0) {
                return { kind: "", note: "initial" };
            }
            return new Promise<Record<string, string>>((resolve) => {
                resolveImmediateReload = resolve;
            });
        });
        let immCalls = 0;
        const immEngine = createFormEngine({
            schema: {
                formId: "imm-reload-supersedes-restore",
                schemaVersion: "1.0",
                load: { entitySourceId: "deferred-imm", paramKey: "id" },
                structure: [
                    { kind: "field", id: "kind", fieldType: "text" },
                    { kind: "field", id: "note", fieldType: "text" },
                ],
            },
            registry: immReg,
            context: { id: "1" },
        });
        await immEngine.ready;
        const immBaseSnap = immEngine.snapshot();
        // Start restore and immediately start reload without yielding a microtask.
        const immRestore = immEngine.restore(
            {
                ...immBaseSnap,
                current: { ...immBaseSnap.current, note: "stale-draft" },
            },
            { onStale: "keep-draft" },
        );
        const immReload = immEngine.reload();
        await expect(immRestore).rejects.toMatchObject({
            diagnostic: { code: "E_SUPERSEDED" },
        });
        // Older restore must not have written before reload resolves.
        expect(immEngine.field("note").get().value).toBe("initial");
        resolveImmediateReload({ kind: "", note: "fresh-reload" });
        await immReload;
        expect(immEngine.field("note").get().value).toBe("fresh-reload");
        immEngine.dispose();
        reloadEngine.dispose();

        // 5. Restoring a parent dynamic group that changes a nested group's
        //    schemaSourceId defers all subscriber notifications until every
        //    staged group is installed (no partial-restore notification).
        const nestedReg = createCoreRegistry()
            .schemaSource("outer-src", ({ discriminator }) => [
                { kind: "field", id: "innerKind", fieldType: "text" },
                {
                    kind: "dynamic-group",
                    id: "inner",
                    dataScope: true,
                    discriminator: "../innerKind",
                    schemaSourceId:
                        discriminator === "v2" ? "inner-v2" : "inner-v1",
                },
            ])
            .schemaSource("inner-v1", () => [
                { kind: "field", id: "oldField", fieldType: "text" },
                { kind: "field", id: "sharedField", fieldType: "text" },
            ])
            .schemaSource("inner-v2", () => [
                { kind: "field", id: "newField", fieldType: "text" },
                { kind: "field", id: "sharedField", fieldType: "text" },
            ]);
        const nestedEngine = createFormEngine({
            schema: {
                formId: "nested-dg-source-swap",
                schemaVersion: "1.0",
                structure: [
                    { kind: "field", id: "outerKind", fieldType: "text" },
                    {
                        kind: "dynamic-group",
                        id: "outer",
                        dataScope: true,
                        discriminator: "/outerKind",
                        schemaSourceId: "outer-src",
                    },
                ],
            },
            registry: nestedReg,
            values: {
                outerKind: "v1",
                outer: { innerKind: "sub", inner: { oldField: "live-v1" } },
            },
        });
        await nestedEngine.ready;

        const flushTicks = async (): Promise<void> => {
            for (let i = 0; i < 8; i++) {
                await Promise.resolve();
            }
        };

        // Edit to v2 (which changes nested group's schemaSourceId to inner-v2) and snapshot.
        nestedEngine.field("outerKind").set("v2");
        await flushTicks();
        nestedEngine.field("outer.innerKind").set("sub");
        await flushTicks();
        nestedEngine.field("outer.inner.newField").set("restored-v2");
        nestedEngine.field("outer.inner.sharedField").set("shared-v2");
        const v2Snap = nestedEngine.snapshot();

        // Switch live state back to v1 so inner uses schemaSourceId "inner-v1".
        nestedEngine.field("outerKind").set("v1");
        await flushTicks();
        nestedEngine.field("outer.innerKind").set("sub");
        await flushTicks();
        expect(
            nestedEngine.dynamicGroup("outer.inner").state.get().status,
        ).toBe("ready");

        const observedDuringRestore: Array<{
            readonly outerStatus: string;
            readonly innerStatus: string;
            readonly newFieldVal: unknown;
            readonly sharedFieldVal: unknown;
        }> = [];
        const unsub = nestedEngine.subscribeForm(() => {
            observedDuringRestore.push({
                outerStatus: nestedEngine.dynamicGroup("outer").state.get()
                    .status,
                innerStatus: nestedEngine
                    .dynamicGroup("outer.inner")
                    .state.get().status,
                newFieldVal: nestedEngine.field("outer.inner.newField").get()
                    .value,
                sharedFieldVal: nestedEngine
                    .field("outer.inner.sharedField")
                    .get().value,
            });
        });

        await nestedEngine.restore(v2Snap, { onStale: "keep-draft" });
        unsub();

        expect(observedDuringRestore.length).toBeGreaterThan(0);
        // Every notification must observe the complete restored state (never
        // an intermediate notification where inner was removed to "idle", and
        // shared field values must not be wiped by orphan policy).
        for (const obs of observedDuringRestore) {
            expect(obs.outerStatus).toBe("ready");
            expect(obs.innerStatus).toBe("ready");
            expect(obs.newFieldVal).toBe("restored-v2");
            expect(obs.sharedFieldVal).toBe("shared-v2");
        }
        nestedEngine.dispose();
    });
});
