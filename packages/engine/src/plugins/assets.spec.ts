import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import type { FormSchema } from "@formgraph/schema";
import { describe, expect, it, vi } from "vitest";

import {
    createFormEngine as createCoreEngine,
    createRegistry as createCoreRegistry,
    loadSchema as loadCoreSchema,
} from "../core.js";
import {
    createFormEngine,
    createRegistry,
    loadSchema,
    ValidatorRegistry,
    type AssetController,
    type AssetFile,
    type AssetStore,
    type AssetUploadResult,
} from "../index.js";
import { assetsPlugin } from "./assets.js";

function makeDeferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

async function flushMicrotasks(): Promise<void> {
    for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
    }
}

const singleAssetSchema: FormSchema = {
    schemaVersion: "1.0",
    formId: "asset-form",
    nodes: [
        {
            kind: "field",
            id: "avatar",
            fieldType: "asset",
            storeId: "s3",
            conditions: { required: true },
            validations: [
                {
                    type: "accept",
                    value: ["image/*"],
                },
                {
                    type: "max-bytes",
                    value: 1000,
                },
            ],
        },
        {
            kind: "field",
            id: "docs",
            fieldType: "multi-asset",
            storeId: "s3",
            validations: [
                {
                    type: "max-files",
                    value: 2,
                },
            ],
        },
    ],
};

describe("assets plugin", () => {
    it("emits E_PLUGIN_MISSING on @formgraph/engine/core when assets plugin is not registered", async () => {
        const coreReg = createCoreRegistry();
        const res = await loadCoreSchema(singleAssetSchema, {
            registry: coreReg,
        });
        expect(res.ok).toBe(false);
        expect(res.diagnostics.some((d) => d.code === "E_PLUGIN_MISSING")).toBe(
            true,
        );

        // Default @formgraph/engine entry pre-registers assetsPlugin.
        const defaultRes = await loadSchema(singleAssetSchema, {
            registry: createRegistry().assetStore("s3", {
                upload: async () => ({ ref: "s3://ok" }),
            }),
        });
        expect(defaultRes.ok).toBe(true);
    });

    it("manages upload lifecycle: queued -> uploading -> progress -> ready, error -> retry, remove + abort", async () => {
        const d1 = makeDeferred<AssetUploadResult>();
        const d2 = makeDeferred<AssetUploadResult>();
        let progressCb: ((p: number) => void) | undefined;
        let call = 0;
        const removedRefs: string[] = [];

        const store: AssetStore = {
            upload(_file, { onProgress }) {
                call += 1;
                progressCb = onProgress;
                return call === 1 ? d1.promise : d2.promise;
            },
            remove(ref) {
                removedRefs.push(ref);
            },
        };

        const registry = createRegistry({
            assetStores: { s3: store },
        });
        const loaded = await loadSchema(singleAssetSchema, { registry });
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) throw new Error("expected ok");

        const engine = createFormEngine({
            schema: loaded.schema,
            registry,
        });

        const ctrl = engine.field("avatar").plugins
            ?.assets as unknown as AssetController;

        const file: AssetFile = {
            name: "photo.png",
            size: 500,
            type: "image/png",
        };
        ctrl.add(file);

        expect(ctrl.items()).toHaveLength(1);
        const id = ctrl.items()[0]!.id;
        expect(ctrl.items()[0]!.status).toBe("uploading");

        progressCb?.(0.5);
        expect(ctrl.items()[0]!.progress).toBe(0.5);

        // Fail first upload -> status becomes "error".
        d1.reject(new Error("network down"));
        await flushMicrotasks();
        expect(ctrl.items()[0]!.status).toBe("error");
        expect(ctrl.items()[0]!.error).toBe("network down");

        // Retry -> succeeds and becomes "ready".
        ctrl.retry(id);
        expect(ctrl.items()[0]!.status).toBe("uploading");
        d2.resolve({ ref: "s3://bucket/photo.png", meta: { width: 64 } });
        await flushMicrotasks();
        expect(ctrl.items()[0]!.status).toBe("ready");
        expect(ctrl.items()[0]!.ref).toBe("s3://bucket/photo.png");

        // Export snapshot strips `file` and retains ready item metadata.
        const snap = engine.exportState();
        const exportedAvatar = snap.layers.current.avatar as Record<
            string,
            unknown
        >;
        expect(exportedAvatar.status).toBe("ready");
        expect(exportedAvatar.ref).toBe("s3://bucket/photo.png");
        expect(exportedAvatar.file).toBeUndefined();

        // Removing a ready item invokes store.remove(ref).
        ctrl.remove(id);
        await flushMicrotasks();
        expect(ctrl.items()).toHaveLength(0);
        expect(removedRefs).toEqual(["s3://bucket/photo.png"]);
    });

    it("enforces concurrency queue limit and aborts in-flight uploads on dispose()", async () => {
        const deferreds = [
            makeDeferred<AssetUploadResult>(),
            makeDeferred<AssetUploadResult>(),
            makeDeferred<AssetUploadResult>(),
        ];
        let started = 0;
        let aborts = 0;

        const store: AssetStore = {
            upload(_file, { signal }) {
                const idx = started++;
                signal.addEventListener?.("abort", () => {
                    aborts += 1;
                });
                return deferreds[idx]!.promise;
            },
        };

        const registry = createCoreRegistry({
            plugins: [assetsPlugin],
            assetStores: { s3: store },
        });
        const loaded = await loadCoreSchema(singleAssetSchema, { registry });
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) throw new Error("expected ok");

        const engine = createCoreEngine({
            schema: loaded.schema,
            registry,
            plugins: { assets: { concurrency: 2 } },
        });

        const ctrl = engine.field("docs").plugins
            ?.assets as unknown as AssetController;
        ctrl.add([
            { name: "a.pdf", size: 10, type: "application/pdf" },
            { name: "b.pdf", size: 10, type: "application/pdf" },
            { name: "c.pdf", size: 10, type: "application/pdf" },
        ]);

        expect(started).toBe(2);
        expect(ctrl.items().map((i) => i.status)).toEqual([
            "uploading",
            "uploading",
            "queued",
        ]);

        deferreds[0]!.resolve({ ref: "s3://a" });
        await flushMicrotasks();
        expect(started).toBe(3);
        expect(ctrl.items().map((i) => i.status)).toEqual([
            "ready",
            "uploading",
            "uploading",
        ]);

        // Dispose aborts the 2 in-flight uploads.
        engine.dispose();
        expect(aborts).toBe(2);
    });

    it("validates accept, max-bytes, max-files, required, and gates submit() on pending/failed uploads", async () => {
        const pending = makeDeferred<AssetUploadResult>();
        const target = vi.fn<() => Promise<{ ok: true }>>(async () => ({
            ok: true as const,
        }));

        const store: AssetStore = {
            upload() {
                return pending.promise;
            },
        };

        const registry = createRegistry()
            .assetStore("s3", store)
            .submitTarget("save", target);
        const schemaWithSubmit: FormSchema = {
            ...singleAssetSchema,
            submission: {
                targetId: "save",
            },
        };
        const loaded = await loadSchema(schemaWithSubmit, { registry });
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) throw new Error("expected ok");

        const engine = createFormEngine({
            schema: loaded.schema,
            registry,
        });

        // Empty avatar fails required validation via custom `isEmpty`.
        const emptyCheck = engine.validate("avatar");
        expect(emptyCheck.valid).toBe(false);

        const avatarCtrl = engine.field("avatar").plugins
            ?.assets as unknown as AssetController;
        const docsCtrl = engine.field("docs").plugins
            ?.assets as unknown as AssetController;

        // Invalid MIME triggers accept validator.
        avatarCtrl.add({
            name: "bad.exe",
            size: 100,
            type: "application/octet-stream",
        });
        const badMimeCheck = engine.validate("avatar");
        expect(badMimeCheck.valid).toBe(false);
        expect(badMimeCheck.notices.some((e) => e.code === "accept")).toBe(
            true,
        );

        // Valid MIME but oversized file triggers max-bytes validator.
        avatarCtrl.add({
            name: "huge.png",
            size: 5000,
            type: "image/png",
        });
        const hugeCheck = engine.validate("avatar");
        expect(hugeCheck.valid).toBe(false);
        expect(hugeCheck.notices.some((e) => e.code === "max-bytes")).toBe(
            true,
        );

        // Exceeding max-files triggers max-files validator.
        docsCtrl.add([
            { name: "1.pdf", size: 10, type: "application/pdf" },
            { name: "2.pdf", size: 10, type: "application/pdf" },
            { name: "3.pdf", size: 10, type: "application/pdf" },
        ]);
        const docsCheck = engine.validate("docs");
        expect(docsCheck.valid).toBe(false);
        expect(docsCheck.notices.some((e) => e.code === "max-files")).toBe(
            true,
        );

        // Replace with valid files; submit with default awaitAsync awaits the upload and succeeds once ready.
        for (const it of docsCtrl.items()) docsCtrl.remove(it.id);
        avatarCtrl.add({ name: "ok.png", size: 100, type: "image/png" });

        const submitPromise = engine.submit();
        pending.resolve({ ref: "s3://ok.png" });
        const result = await submitPromise;
        expect(result.status).toBe("ok");
        expect(target).toHaveBeenCalledTimes(1);
    });

    it("skips submit with reason 'pending' when awaitAsync is false and blocks with E_ASSET_FAILED on failed upload", async () => {
        const pending = makeDeferred<AssetUploadResult>();
        const registry = createRegistry()
            .assetStore("s3", {
                upload() {
                    return pending.promise;
                },
            })
            .submitTarget("save", async () => ({ ok: true as const }));

        const loadedNoAwait = await loadSchema(
            {
                ...singleAssetSchema,
                submission: { targetId: "save", awaitAsync: false },
            },
            { registry },
        );
        expect(loadedNoAwait.ok).toBe(true);
        if (!loadedNoAwait.ok) throw new Error("expected ok");

        const engineNoAwait = createFormEngine({
            schema: loadedNoAwait.schema,
            registry,
        });
        const ctrl1 = engineNoAwait.field("avatar").plugins
            ?.assets as unknown as AssetController;
        ctrl1.add({ name: "ok.png", size: 100, type: "image/png" });
        const skipped = await engineNoAwait.submit();
        expect(skipped).toEqual({ status: "skipped", reason: "pending" });

        // Failed upload blocks submit with E_ASSET_FAILED notice.
        const failRegistry = createRegistry()
            .assetStore("s3", {
                upload() {
                    return Promise.reject(new Error("upload boom"));
                },
            })
            .submitTarget("save", async () => ({ ok: true as const }));
        const loadedFail = await loadSchema(
            {
                ...singleAssetSchema,
                submission: { targetId: "save" },
            },
            { registry: failRegistry },
        );
        expect(loadedFail.ok).toBe(true);
        if (!loadedFail.ok) throw new Error("expected ok");

        const engineFail = createFormEngine({
            schema: loadedFail.schema,
            registry: failRegistry,
        });
        const ctrl2 = engineFail.field("avatar").plugins
            ?.assets as unknown as AssetController;
        ctrl2.add({ name: "ok.png", size: 100, type: "image/png" });
        await flushMicrotasks();

        const res = await engineFail.submit();
        expect(res.status).toBe("invalid");
        const notices = res.status === "invalid" ? res.notices : [];
        expect(notices.some((e) => e.code === "E_ASSET_FAILED")).toBe(true);
    });

    it("clears stale error on retry() and queues hidden-asset completion during in-flight submitTarget", async () => {
        const uploadDeferred = makeDeferred<AssetUploadResult>();
        const targetDeferred = makeDeferred<{ ok: true }>();
        let attempt = 0;

        const registry = createRegistry()
            .evaluator("jsonlogic", createJsonLogicEvaluator())
            .assetStore("s3", {
                upload() {
                    attempt += 1;
                    if (attempt === 1) {
                        return Promise.reject(new Error("transient failure"));
                    }
                    return uploadDeferred.promise;
                },
            })
            .submitTarget("save", () => targetDeferred.promise);

        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "assets-retry-hidden",
            nodes: [
                {
                    kind: "field",
                    id: "showAvatar",
                    fieldType: "boolean",
                    defaultValue: true,
                },
                {
                    kind: "field",
                    id: "name",
                    fieldType: "text",
                    defaultValue: "Alice",
                },
                {
                    kind: "field",
                    id: "avatar",
                    fieldType: "asset",
                    storeId: "s3",
                    conditions: {
                        visible: {
                            lang: "jsonlogic",
                            expr: { var: "/showAvatar" },
                        },
                    },
                },
            ],
            submission: { targetId: "save" },
        };

        const loaded = await loadSchema(schema, { registry });
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) throw new Error("expected ok");

        const engine = createFormEngine({ schema: loaded.schema, registry });
        const ctrl = engine.field("avatar").plugins
            ?.assets as unknown as AssetController;

        // First upload fails -> retry clears stale `error` once queued/uploading.
        ctrl.add({ name: "a.png", size: 10, type: "image/png" });
        await flushMicrotasks();
        expect(ctrl.items()[0]?.status).toBe("error");
        expect(ctrl.items()[0]?.error).toBe("transient failure");

        ctrl.retry(ctrl.items()[0]!.id);
        expect(ctrl.items()[0]?.status).toBe("uploading");
        expect(ctrl.items()[0]?.error).toBeUndefined();

        // Hide the asset, start submit(), and resolve the hidden upload mid-target.
        engine.setValue("showAvatar", false);
        const submitPromise = engine.submit();
        await flushMicrotasks();

        // Non-pending host writes remain locked during submit.
        expect(() =>
            engine.setValue("name", "Bob", { origin: "host" }),
        ).toThrow("Cannot mutate form state while submission is in flight.");

        // Hidden asset completion queues safely without unhandled rejection and flushes after submit.
        uploadDeferred.resolve({ ref: "s3://a.png" });
        await flushMicrotasks();

        targetDeferred.resolve({ ok: true });
        const result = await submitPromise;
        expect(result.status).toBe("ok");
        expect(ctrl.items()[0]?.status).toBe("ready");
        expect(ctrl.items()[0]?.ref).toBe("s3://a.png");
        expect(ctrl.items()[0]?.error).toBeUndefined();
    });

    it("loads asset schemas via plain EngineRegistry objects with assetStores and installs assetsPlugin", async () => {
        const plainRegistry = {
            assetStores: new Map([
                [
                    "s3",
                    {
                        upload: async () => ({ ref: "s3://plain.png" }),
                    },
                ],
            ]),
        };
        const loaded = await loadSchema(singleAssetSchema, {
            registry: plainRegistry,
        });
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) return;

        const engine = createFormEngine({
            schema: loaded.schema,
            registry: plainRegistry,
        });
        const ctrl = engine.field("avatar").plugins?.assets as
            | AssetController
            | undefined;
        expect(ctrl).toBeDefined();

        // Overlapping custom `accept` validator and `asset` fieldType on a plain
        // EngineRegistry must be preserved without throwing E_REGISTRY_DUPLICATE.
        const customAccept = vi.fn<() => true>(() => true);
        const validators = new ValidatorRegistry();
        validators.register("accept", customAccept);
        const overlappingPlain = {
            validators,
            assetStores: plainRegistry.assetStores,
            fieldTypes: new Map([
                [
                    "asset",
                    {
                        value: {
                            "~standard": {
                                version: 1 as const,
                                vendor: "custom",
                                validate: (v: unknown) => ({ value: v }),
                            },
                        },
                        empty: null,
                        isEmpty: (v: unknown) => v == null,
                    },
                ],
            ]),
        };
        const engine2 = createFormEngine({
            schema: singleAssetSchema,
            registry: overlappingPlain,
            values: {
                avatar: {
                    id: "asset-1",
                    status: "ready",
                    ref: "s3://ok.png",
                    file: {
                        name: "doc.pdf",
                        size: 10,
                        type: "application/pdf",
                    },
                },
            },
        });
        engine2.validate();
        expect(customAccept).toHaveBeenCalled();
    });

    it("preserves ref-only saved assets, populates top-level file metadata, and avoids ID collisions after restore", async () => {
        const gallerySchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "gallery-form",
            nodes: [
                {
                    kind: "field",
                    id: "gallery",
                    fieldType: "multi-asset",
                    storeId: "s3",
                },
            ],
        };
        const store: AssetStore = {
            upload: async (file) => ({ ref: `s3://${file.name}` }),
        };
        const registry = createRegistry({ assetStores: { s3: store } });

        const engine = createFormEngine({
            schema: gallerySchema,
            registry,
            values: {
                gallery: [
                    {
                        ref: "s3://saved.png",
                        name: "saved.png",
                        size: 42,
                        mime: "image/png",
                    },
                    {
                        id: "asset-1",
                        status: "ready",
                        ref: "s3://restored.png",
                        name: "restored.png",
                        size: 99,
                        mime: "image/png",
                    },
                ],
            },
        });

        const ctrl = engine.field("gallery").plugins
            ?.assets as unknown as AssetController;
        expect(ctrl.items()).toHaveLength(2);
        expect(ctrl.items()[0]?.ref).toBe("s3://saved.png");
        expect(ctrl.items()[0]?.status).toBe("ready");

        const file: AssetFile = {
            name: "new.png",
            size: 128,
            type: "image/png",
        };
        ctrl.add(file);
        await flushMicrotasks();

        const items = ctrl.items();
        expect(items).toHaveLength(3);
        const added = items[2]!;
        expect(added.id).not.toBe("asset-1");
        expect(added.name).toBe("new.png");
        expect(added.size).toBe(128);
        expect(added.mime).toBe("image/png");

        const snap = engine.exportState();
        const snapGallery = (snap.layers.current as { gallery?: unknown[] })
            .gallery;
        expect(snapGallery).toHaveLength(3);
        expect((snapGallery?.[0] as { ref?: string })?.ref).toBe(
            "s3://saved.png",
        );
        expect((snapGallery?.[2] as { size?: number })?.size).toBe(128);
    });

    it("releases queue capacity when a cancelled upload never settles", async () => {
        const gallerySchema: FormSchema = {
            schemaVersion: "1.0",
            formId: "gallery-cancel-form",
            nodes: [
                {
                    kind: "field",
                    id: "gallery",
                    fieldType: "multi-asset",
                    storeId: "s3",
                },
            ],
        };
        const started: string[] = [];
        const store: AssetStore = {
            upload: (file) => {
                started.push(file.name);
                if (file.name === "hang.png") {
                    return {
                        promise: new Promise<AssetUploadResult>(() => {}),
                        abort: () => {},
                    };
                }
                return Promise.resolve({ ref: `s3://${file.name}` });
            },
        };
        const registry = createRegistry({ assetStores: { s3: store } });

        const engine = createFormEngine({
            schema: gallerySchema,
            registry,
            plugins: { assets: { concurrency: 1 } },
        });
        const ctrl = engine.field("gallery").plugins
            ?.assets as unknown as AssetController;
        ctrl.add([
            { name: "hang.png", size: 10, type: "image/png" },
            { name: "next.png", size: 20, type: "image/png" },
        ]);
        await flushMicrotasks();
        expect(started).toEqual(["hang.png"]);

        const hangId = ctrl.items()[0]!.id;
        ctrl.remove(hangId);
        await flushMicrotasks();

        expect(started).toEqual(["hang.png", "next.png"]);
        expect(ctrl.items()).toHaveLength(1);
        expect(ctrl.items()[0]?.status).toBe("ready");
        expect(ctrl.items()[0]?.ref).toBe("s3://next.png");
    });

    it("does not delete stored assets when remove() is rejected during an in-flight submit", async () => {
        const removedRefs: string[] = [];
        const targetDeferred = makeDeferred<{ readonly ok: true }>();
        const store: AssetStore = {
            upload: async (file) => ({ ref: `s3://${file.name}` }),
            remove: async (ref) => {
                removedRefs.push(ref);
            },
        };
        const schema: FormSchema = {
            ...singleAssetSchema,
            submission: { targetId: "save" },
        };
        const registry = createRegistry({
            assetStores: { s3: store },
        }).submitTarget("save", () => targetDeferred.promise);

        const engine = createFormEngine({
            schema,
            registry,
            values: {
                avatar: {
                    id: "asset-1",
                    status: "ready",
                    ref: "s3://keep.png",
                },
            },
        });
        const ctrl = engine.field("avatar").plugins
            ?.assets as unknown as AssetController;
        const submitPromise = engine.submit();
        await flushMicrotasks();

        expect(() => ctrl.remove("asset-1")).toThrow(
            "Cannot mutate form state while submission is in flight.",
        );
        await flushMicrotasks();
        expect(removedRefs).toEqual([]);
        expect(ctrl.items()[0]?.ref).toBe("s3://keep.png");

        targetDeferred.resolve({ ok: true });
        await submitPromise;
    });

    it("scopes upload cancellation per field so removing a restored asset-1 in field B does not cancel field A", async () => {
        const uploadDeferred = makeDeferred<AssetUploadResult>();
        let aborted = false;
        const store: AssetStore = {
            upload: (_file, { signal }) => {
                signal.addEventListener?.("abort", () => {
                    aborted = true;
                });
                return {
                    promise: uploadDeferred.promise,
                    abort: () => {
                        aborted = true;
                    },
                };
            },
        };
        const registry = createRegistry({ assetStores: { s3: store } });
        const engine = createFormEngine({
            schema: singleAssetSchema,
            registry,
            values: {
                docs: [
                    {
                        id: "asset-1",
                        status: "ready",
                        ref: "s3://doc-1.png",
                    },
                ],
            },
        });

        const avatarCtrl = engine.field("avatar").plugins
            ?.assets as unknown as AssetController;
        const docsCtrl = engine.field("docs").plugins
            ?.assets as unknown as AssetController;

        // Upload in field A gets "asset-1", matching restored ID in field B.
        avatarCtrl.add({ name: "a.png", size: 10, type: "image/png" });
        expect(avatarCtrl.items()[0]?.id).toBe("asset-1");
        expect(avatarCtrl.items()[0]?.status).toBe("uploading");

        // Removing "asset-1" from field B must not abort field A's upload.
        docsCtrl.remove("asset-1");
        expect(aborted).toBe(false);

        uploadDeferred.resolve({ ref: "s3://a.png" });
        await flushMicrotasks();
        expect(avatarCtrl.items()[0]?.status).toBe("ready");
        expect(avatarCtrl.items()[0]?.ref).toBe("s3://a.png");
    });

    it("does not loop infinitely when a deferred asset patch triggers a throwing subscriber", async () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "asset-throw-sub",
            nodes: [
                {
                    kind: "field",
                    id: "avatar",
                    fieldType: "asset",
                    storeId: "s3",
                },
                {
                    kind: "field",
                    id: "name",
                    fieldType: "text",
                },
            ],
        };
        const uploadDeferred = makeDeferred<AssetUploadResult>();
        const store: AssetStore = {
            upload: () => uploadDeferred.promise,
        };
        const registry = createRegistry({ assetStores: { s3: store } });
        const engine = createFormEngine({ schema, registry });

        let calls = 0;
        engine.field("avatar").subscribe(() => {
            calls += 1;
            if (calls > 1) {
                throw new Error("subscriber failure");
            }
        });

        const ctrl = engine.field("avatar").plugins
            ?.assets as unknown as AssetController;
        ctrl.add({ name: "pic.png", size: 10, type: "image/png" });
        uploadDeferred.resolve({ ref: "s3://pic.png" });
        await flushMicrotasks();

        // Editing an unrelated field flushes deferred patches once without looping.
        engine.setValue("name", "Alice");
        expect(calls).toBeLessThan(10);
    });

    it("re-runs submit-triggered async validation when an upload finishes during the initial async validation wait", async () => {
        const titleCheck = makeDeferred<true>();
        const avatarCheck = makeDeferred<{
            readonly severity: "error";
            readonly message: string;
        }>();
        const uploadDeferred = makeDeferred<AssetUploadResult>();
        const targetFn = vi.fn<() => Promise<{ readonly ok: true }>>(
            async () => ({ ok: true as const }),
        );
        let avatarCheckCalls = 0;

        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "submit-race-form",
            validation: { mode: "change" },
            submission: { targetId: "save" },
            nodes: [
                {
                    kind: "field",
                    id: "title",
                    fieldType: "text",
                    asyncValidations: [
                        {
                            sourceId: "checkTitle",
                            debounceMs: 0,
                            trigger: "change",
                        },
                    ],
                },
                {
                    kind: "field",
                    id: "avatar",
                    fieldType: "asset",
                    storeId: "s3",
                    asyncValidations: [
                        {
                            sourceId: "checkAvatar",
                            debounceMs: 0,
                            trigger: "submit",
                        },
                    ],
                },
            ],
        };

        const registry = createRegistry({
            assetStores: {
                s3: { upload: () => uploadDeferred.promise },
            },
        })
            .validationSource("checkTitle", () => titleCheck.promise)
            .validationSource("checkAvatar", ({ value }) => {
                avatarCheckCalls += 1;
                const ref = (value as { ref?: string } | null)?.ref;
                if (!ref) return true;
                return avatarCheck.promise;
            })
            .submitTarget("save", targetFn);

        const engine = createFormEngine({
            schema,
            registry,
            values: { title: "hello" },
        });
        const avatarCtrl = engine.field("avatar").plugins
            ?.assets as unknown as AssetController;
        avatarCtrl.add({ name: "a.png", size: 10, type: "image/png" });

        // Start submit() -> initial async validation waits on checkTitle and
        // runs checkAvatar once on the still-uploading (ref-less) value.
        const submitPromise = engine.submit();
        await flushMicrotasks();
        expect(avatarCheckCalls).toBe(1);

        // Upload finishes BEFORE checkTitle resolves. Because checkAvatar is
        // submit-triggered, it does NOT run during the initial wait, and by the
        // time checkTitle resolves the pending-field scan sees no pending field.
        uploadDeferred.resolve({ ref: "s3://bad.png" });
        await flushMicrotasks();
        expect(avatarCheckCalls).toBe(1);

        // Resolve initial validation wait -> post-pending settlement must re-run
        // checkAvatar on the completed upload before calling targetFn.
        titleCheck.resolve(true);
        await flushMicrotasks();

        expect(avatarCheckCalls).toBe(2);
        expect(targetFn).not.toHaveBeenCalled();

        avatarCheck.resolve({
            severity: "error",
            message: "Image rejected",
        });
        const result = await submitPromise;
        expect(result.status).toBe("invalid");
        expect(targetFn).not.toHaveBeenCalled();
    });

    it("settles async validation triggered by an upload that finishes after the initial async validation wait resolves", async () => {
        const titleCheck = makeDeferred<true>();
        const avatarCheck = makeDeferred<{
            readonly severity: "error";
            readonly message: string;
        }>();
        const uploadDeferred = makeDeferred<AssetUploadResult>();
        const targetFn = vi.fn<() => Promise<{ readonly ok: true }>>(
            async () => ({ ok: true as const }),
        );
        let avatarCheckCalls = 0;

        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "submit-after-initial-wait-form",
            validation: { mode: "change" },
            submission: { targetId: "save" },
            nodes: [
                {
                    kind: "field",
                    id: "title",
                    fieldType: "text",
                    asyncValidations: [
                        {
                            sourceId: "checkTitle",
                            debounceMs: 0,
                            trigger: "change",
                        },
                    ],
                },
                {
                    kind: "field",
                    id: "avatar",
                    fieldType: "asset",
                    storeId: "s3",
                    asyncValidations: [
                        {
                            sourceId: "checkAvatar",
                            debounceMs: 0,
                            trigger: "change",
                        },
                    ],
                },
            ],
        };

        const registry = createRegistry({
            assetStores: {
                s3: { upload: () => uploadDeferred.promise },
            },
        })
            .validationSource("checkTitle", () => titleCheck.promise)
            .validationSource("checkAvatar", ({ value }) => {
                avatarCheckCalls += 1;
                const ref = (value as { ref?: string } | null)?.ref;
                if (!ref) return true;
                return avatarCheck.promise;
            })
            .submitTarget("save", targetFn);

        const engine = createFormEngine({
            schema,
            registry,
            values: { title: "hello" },
        });
        const avatarCtrl = engine.field("avatar").plugins
            ?.assets as unknown as AssetController;
        avatarCtrl.add({ name: "a.png", size: 10, type: "image/png" });

        // Start submit() -> initial async validation waits on checkTitle.
        const submitPromise = engine.submit();
        await flushMicrotasks();

        // Initial validation wait resolves BEFORE the upload completes; submit()
        // now waits in the pending-field gate for avatar.
        titleCheck.resolve(true);
        await flushMicrotasks();
        expect(targetFn).not.toHaveBeenCalled();

        // Upload finishes after the initial wait resolved -> triggers checkAvatar.
        uploadDeferred.resolve({ ref: "s3://bad.png" });
        await flushMicrotasks();

        expect(avatarCheckCalls).toBeGreaterThanOrEqual(2);
        expect(targetFn).not.toHaveBeenCalled();

        avatarCheck.resolve({
            severity: "error",
            message: "Image rejected",
        });
        const result = await submitPromise;
        expect(result.status).toBe("invalid");
        expect(targetFn).not.toHaveBeenCalled();
    });

    it("re-runs component validation during submit when an upload completes while a component validator is resolving or rejecting", async () => {
        for (const mode of ["resolve", "reject"] as const) {
            const uploadDeferred = makeDeferred<AssetUploadResult>();
            const firstValidate = makeDeferred<void>();
            const targetFn = vi.fn<() => Promise<{ readonly ok: true }>>(
                async () => ({ ok: true as const }),
            );
            let validatorCalls = 0;

            const schema: FormSchema = {
                schemaVersion: "1.0",
                formId: `submit-comp-validator-race-${mode}`,
                submission: { targetId: "save" },
                nodes: [
                    {
                        kind: "field",
                        id: "avatar",
                        fieldType: "asset",
                        storeId: "s3",
                    },
                ],
            };
            const registry = createRegistry({
                assetStores: {
                    s3: { upload: () => uploadDeferred.promise },
                },
            }).submitTarget("save", targetFn);

            const engine = createFormEngine({ schema, registry });
            const avatarCtrl = engine.field("avatar").plugins
                ?.assets as unknown as AssetController;
            const unreg = engine
                .field("avatar")
                .onValidate("widget", async () => {
                    validatorCalls += 1;
                    if (validatorCalls === 1) {
                        await firstValidate.promise;
                        if (mode === "reject") {
                            throw new Error("stale-validator-error");
                        }
                        return [];
                    }
                    const current = engine.field("avatar").get().value as {
                        ref?: string;
                    } | null;
                    if (current?.ref === "s3://bad-image.png") {
                        return [
                            {
                                severity: "error",
                                message: "Disallowed image ref",
                            },
                        ];
                    }
                    return [];
                });

            avatarCtrl.add({ name: "bad.png", size: 10, type: "image/png" });
            const submitPromise = engine.submit();
            await flushMicrotasks();
            expect(validatorCalls).toBe(1);

            // Upload completes while the first component validator call is in flight.
            uploadDeferred.resolve({ ref: "s3://bad-image.png" });
            await flushMicrotasks();
            firstValidate.resolve(undefined);

            const result = await submitPromise;
            expect(validatorCalls).toBeGreaterThanOrEqual(2);
            expect(result.status).toBe("invalid");
            expect(targetFn).not.toHaveBeenCalled();
            unreg();
            engine.dispose();
        }
    });
});
