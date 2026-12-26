import type { FormSchema, Json } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    createFormEngine,
    createRegistry,
    definePlugin,
    EngineDiagnosticError,
    type SubmitTargetResult,
} from "./index.js";

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

describe("Loading, reloading, submission, conflicts, resume & server mode (Phase 8)", () => {
    it("loads initial entity via EntitySource with reverse serializeAs, inbound transformer, and missing policy", async () => {
        const reg = createRegistry()
            .entitySource("user-loader", async ({ id }) => ({
                user_name: `User ${String(id)}`,
                meta_tag: "vip",
            }))
            .inboundTransformer("enrich", (raw, mapped) => ({
                ...(mapped as Record<string, Json>),
                tag: (raw as Record<string, Json>)["meta_tag"] ?? "",
            }));

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "load-test",
            load: {
                entitySourceId: "user-loader",
                paramKey: "userId",
                transformerId: "enrich",
                missing: "empty",
            },
            structure: [
                {
                    kind: "field",
                    id: "name",
                    fieldType: "text",
                    serializeAs: "user_name",
                },
                {
                    kind: "field",
                    id: "tag",
                    fieldType: "text",
                },
                {
                    kind: "field",
                    id: "bio",
                    fieldType: "text",
                    defaultValue: "default-bio",
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: reg,
            params: { userId: "42" },
        });

        expect(engine.getFormState().phase).toBe("loading");
        await engine.ready;
        expect(engine.getFormState().phase).toBe("ready");
        expect(engine.getValue("name")).toBe("User 42");
        expect(engine.getValue("tag")).toBe("vip");
        // missing: "empty" fills missing fields with type empty value instead of defaultValue
        expect(engine.getValue("bio")).toBe("");
        expect(engine.getFormState().dirty).toBe(false);
        engine.dispose();
    });

    it("supports reload policies (replace, replace-unchanged, preserve-edits) and E_SUPERSEDED", async () => {
        const d1 = deferred<Json>();
        const d2 = deferred<Json>();
        let call = 0;

        const reg = createRegistry().entitySource("loader", async () =>
            call++ === 0 ? d1.promise : d2.promise,
        );

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "reload-policies",
            load: { entitySourceId: "loader", paramKey: "id" },
            structure: [
                { kind: "field", id: "a", fieldType: "text" },
                { kind: "field", id: "b", fieldType: "text" },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: { a: "initA", b: "initB" },
        });

        engine.setValue("a", "editedA");

        // replace-unchanged keeps dirty field `a` and updates clean field `b`.
        await engine.reload({
            entity: { a: "serverA", b: "serverB" },
            policy: "replace-unchanged",
        });
        expect(engine.getValue("a")).toBe("editedA");
        expect(engine.getValue("b")).toBe("serverB");

        // preserve-edits records a conflict on dirty field `a` when server differs.
        await engine.reload({
            entity: { a: "serverA2", b: "serverB2" },
            policy: "preserve-edits",
        });
        expect(engine.getValue("a")).toBe("editedA");
        expect(engine.getValue("b")).toBe("serverB2");
        expect(engine.field("a").get().conflict).toMatchObject({
            local: "editedA",
            external: "serverA2",
        });

        // replace overwrites everything and clears conflicts.
        await engine.reload({
            entity: { a: "freshA", b: "freshB" },
            policy: "replace",
        });
        expect(engine.getValue("a")).toBe("freshA");
        expect(engine.field("a").get().conflict).toBeNull();

        // Concurrent reloads: first rejects with E_SUPERSEDED.
        const p1 = engine.reload();
        const p2 = engine.reload();
        d1.resolve({ a: "stale", b: "stale" });
        d2.resolve({ a: "winner", b: "winner" });

        await expect(p1).rejects.toMatchObject({
            diagnostic: { code: "E_SUPERSEDED" },
        });
        await p2;
        expect(engine.getValue("a")).toBe("winner");
        engine.dispose();
    });

    it("serializes with full/patch, whenHidden/whenDisabled, serializeAs, asset stripping, and outbound transformer", () => {
        const reg = createRegistry()
            .submitTarget("noop", async () => ({ ok: true }))
            .assetStore("uploads", {
                upload: async () => ({ ref: "asset-1" }),
            })
            .outboundTransformer("wrap", (input: unknown) => {
                const { payload } = input as { payload: Json };
                return { wrapped: payload };
            });

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "serialize-test",
            submission: {
                targetId: "noop",
                transformerId: "wrap",
            },
            structure: [
                {
                    kind: "field",
                    id: "firstName",
                    fieldType: "text",
                    serializeAs: "profile.first_name",
                },
                {
                    kind: "field",
                    id: "secret",
                    fieldType: "text",
                    conditions: { visible: false },
                    whenHidden: "exclude",
                },
                {
                    kind: "field",
                    id: "avatar",
                    fieldType: "asset",
                    storeId: "uploads",
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: {
                firstName: "Ada",
                secret: "hidden",
                avatar: {
                    kind: "asset",
                    ref: "asset-1",
                    status: "ready",
                    file: { name: "a.png" },
                } as unknown as Json,
            },
        });

        const full = engine.serialize({ mode: "full" }) as {
            wrapped: Record<string, unknown>;
        };
        expect(full.wrapped).toEqual({
            profile: { first_name: "Ada" },
            avatar: { ref: "asset-1" },
        });

        // Clean patch is empty.
        const cleanPatch = engine.serialize({ mode: "patch" }) as {
            wrapped: Record<string, unknown>;
        };
        expect(cleanPatch.wrapped).toEqual({});

        engine.setValue("firstName", "Grace");
        const dirtyPatch = engine.serialize({ mode: "patch" }) as {
            wrapped: Record<string, unknown>;
        };
        expect(dirtyPatch.wrapped).toEqual({
            profile: { first_name: "Grace" },
        });
        engine.dispose();
    });

    it("enforces edit lock (E_SUBMIT_BUSY), cancellation, plugin hooks, external errors, and reconciliation", async () => {
        const submitStarted = deferred<void>();
        const submitDeferred = deferred<SubmitTargetResult>();
        const hookCalls: string[] = [];

        const auditPlugin = definePlugin("x-audit", {
            setup(api) {
                api.submission.on("before", () => {
                    hookCalls.push("before");
                });
                api.submission.on("success", () => {
                    hookCalls.push("success");
                });
                api.submission.on("failure", () => {
                    hookCalls.push("failure");
                });
                return {
                    exportState: () => ({ count: hookCalls.length }),
                    resumeState: () => {},
                };
            },
        });

        const reg = createRegistry()
            .plugin(auditPlugin)
            .submitTarget("save", async () => {
                submitStarted.resolve();
                return submitDeferred.promise;
            })
            .entitySource("reconcile-check", async () => ({
                status: "confirmed",
                entity: { user_name: "Confirmed" },
            }));

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "submit-lifecycle",
            submission: {
                targetId: "save",
                mode: "full",
                reconcileTargetId: "reconcile-check",
            } as NonNullable<FormSchema["submission"]>,
            structure: [
                {
                    kind: "field",
                    id: "name",
                    fieldType: "text",
                    serializeAs: "user_name",
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: { name: "Initial" },
        });

        engine.setValue("name", "Updated");

        const pendingSubmit = engine.submit();
        // Wait until submitTarget is actually in-flight.
        await submitStarted.promise;
        expect(engine.getFormState().submitting).toBe(true);

        // Mutations during submit throw E_SUBMIT_BUSY.
        expect(() => engine.setValue("name", "Blocked")).toThrow(
            EngineDiagnosticError,
        );
        try {
            engine.setValue("name", "Blocked");
        } catch (err) {
            expect((err as EngineDiagnosticError).diagnostic.code).toBe(
                "E_SUBMIT_BUSY",
            );
        }

        // External update during submit is queued and drained after submit completes.
        engine.applyExternal([{ path: "name", value: "FromServer" }]);
        expect(engine.getValue("name")).toBe("Updated");

        // Cancel triggers aborted status with reconciliationId.
        engine.cancelSubmit();
        submitDeferred.reject(new Error("aborted"));
        const aborted = await pendingSubmit;
        expect(aborted.status).toBe("aborted");
        expect(
            aborted.status === "aborted" ? aborted.reconciliationId : undefined,
        ).toBeTruthy();

        // Queued external update drained cleanly as a conflict on dirty field.
        expect(engine.field("name").get().conflict).toMatchObject({
            local: "Updated",
            external: "FromServer",
        });

        // Reconcile confirms the submission.
        const recId =
            aborted.status === "aborted" ? aborted.reconciliationId! : "";
        const rec = await engine.reconcileSubmit(recId);
        expect(rec.status).toBe("confirmed");
        expect(engine.getValue("name")).toBe("Confirmed");
        expect(engine.getFormState().submitted).toBe(true);
        expect(hookCalls).toContain("before");

        // mapExternalErrors maps wire paths back to data paths and form-level errors.
        engine.mapExternalErrors([
            { path: "user_name", message: "Server says invalid" },
            { path: "", message: "Form-level failure" },
        ]);
        expect(engine.field("name").get().errors[0]?.message).toBe(
            "Server says invalid",
        );
        expect(engine.getFormState().notices[0]?.message).toBe(
            "Form-level failure",
        );
        engine.dispose();
    });

    it("applies external updates and resolves conflicts via engine and field controller", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "conflicts",
            structure: [
                { kind: "field", id: "clean", fieldType: "text" },
                { kind: "field", id: "dirty", fieldType: "text" },
            ],
        };

        const engine = createFormEngine({
            schema,
            values: { clean: "c1", dirty: "d1" },
        });

        engine.setValue("dirty", "local-edit");
        engine.applyExternal([
            { path: "clean", value: "c2" },
            { path: "dirty", value: "remote-edit" },
        ]);

        expect(engine.getValue("clean")).toBe("c2");
        expect(engine.getValue("dirty")).toBe("local-edit");
        expect(engine.field("dirty").get().conflict).toMatchObject({
            local: "local-edit",
            external: "remote-edit",
        });
        expect(engine.getFormState().conflictCount).toBe(1);

        // Resolve via field controller picking external.
        engine.field("dirty").resolveConflict("external");
        expect(engine.getValue("dirty")).toBe("remote-edit");
        expect(engine.field("dirty").get().conflict).toBeNull();
        expect(engine.getFormState().conflictCount).toBe(0);

        // Create another conflict and resolve picking local.
        engine.setValue("dirty", "local-2");
        engine.applyExternal([{ path: "dirty", value: "remote-2" }]);
        engine.resolveConflict("dirty", "local");
        expect(engine.getValue("dirty")).toBe("local-2");
        expect(engine.field("dirty").get().conflict).toBeNull();
        engine.dispose();
    });

    it("exports and resumes state, enforcing E_RESUME_MISMATCH and W_RESUME_SCHEMA_CHANGED", () => {
        const schemaV1: FormSchema = {
            schemaVersion: "0.1",
            formId: "resume-form",
            structure: [{ kind: "field", id: "title", fieldType: "text" }],
        };

        const engine1 = createFormEngine({
            schema: schemaV1,
            values: { title: "v1" },
        });
        engine1.setValue("title", "edited");
        engine1.touch("title");
        const exported = engine1.exportState();
        engine1.dispose();

        // Exact resume succeeds and restores layers + touched meta.
        const engine2 = createFormEngine({
            schema: schemaV1,
            resume: exported,
        });
        expect(engine2.getValue("title")).toBe("edited");
        expect(engine2.field("title").get().dirty).toBe(true);
        expect(engine2.field("title").get().touched).toBe(true);
        engine2.dispose();

        // Different formId throws E_RESUME_MISMATCH.
        const otherSchema: FormSchema = {
            schemaVersion: "0.1",
            formId: "other-form",
            structure: [{ kind: "field", id: "title", fieldType: "text" }],
        };
        expect(() =>
            createFormEngine({ schema: otherSchema, resume: exported }),
        ).toThrow(EngineDiagnosticError);

        // Same formId + version but modified structure emits W_RESUME_SCHEMA_CHANGED.
        const changedSchema: FormSchema = {
            schemaVersion: "0.1",
            formId: "resume-form",
            structure: [
                { kind: "field", id: "title", fieldType: "text" },
                { kind: "field", id: "extra", fieldType: "text" },
            ],
        };
        const engine3 = createFormEngine({
            schema: changedSchema,
            resume: exported,
        });
        expect(
            engine3.diagnostics.some(
                (d) => d.code === "W_RESUME_SCHEMA_CHANGED",
            ),
        ).toBe(true);
        engine3.dispose();
    });

    it("supports server: true mode and rejects submit() with E_SERVER_UNSUPPORTED", async () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "server-mode",
            structure: [
                {
                    kind: "field",
                    id: "email",
                    fieldType: "text",
                    validations: [{ type: "required", message: "Required" }],
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            server: true,
            values: { email: "" },
        });

        await engine.ready;
        const result = await engine.validate();
        expect(result.valid).toBe(false);
        expect(engine.field("email").get().errors[0]?.message).toBe("Required");

        await expect(engine.submit()).rejects.toMatchObject({
            diagnostic: { code: "E_SERVER_UNSUPPORTED" },
        });
        engine.dispose();
    });

    it("guards serializeAs against prototype pollution, handles malformed external error paths, blocks submit on conflicts, preserves unique RowKeys after resume, and honors per-field policies inside arrays", async () => {
        const reg = createRegistry().submitTarget("save", async () => ({
            ok: true,
        }));

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "edge-cases",
            submission: { targetId: "save", conflicts: "block" },
            structure: [
                {
                    kind: "field",
                    id: "evil",
                    fieldType: "text",
                    serializeAs: "__proto__.polluted",
                },
                {
                    kind: "field",
                    id: "name",
                    fieldType: "text",
                },
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "row",
                        children: [
                            {
                                kind: "field",
                                id: "visibleField",
                                fieldType: "text",
                            },
                            {
                                kind: "field",
                                id: "secret",
                                fieldType: "text",
                                conditions: { visible: false },
                                whenHidden: "exclude",
                            },
                            {
                                kind: "field",
                                id: "renamed",
                                fieldType: "text",
                                serializeAs: "wire_renamed",
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: {
                evil: "PWNED",
                name: "Alice",
                items: [
                    { visibleField: "ok", secret: "HIDDEN", renamed: "val" },
                ],
            },
        });

        // 1. Prototype pollution blocked & array field-level serializeAs/whenHidden honored.
        const payload = engine.serialize() as Record<string, unknown>;
        expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
        expect(payload["items"]).toEqual([
            { visibleField: "ok", wire_renamed: "val" },
        ]);

        // 2. Malformed wire path in mapExternalErrors falls back to form-level notice without throwing.
        engine.mapExternalErrors([{ path: "items[bad]", message: "Bad ptr" }]);
        expect(
            engine.getFormState().notices.some((n) => n.message === "Bad ptr"),
        ).toBe(true);

        // 3. applyExternal with value equal to base does NOT create false-positive conflict.
        engine.setValue("name", "Alicia");
        engine.applyExternal([{ path: "name", value: "Alice" }]);
        expect(engine.field("name").get().conflict).toBeNull();

        // 4. Real conflict blocks submit() when submission.conflicts === "block".
        engine.applyExternal([{ path: "name", value: "Bob" }]);
        expect(engine.getFormState().conflictCount).toBe(1);
        const blocked = await engine.submit();
        expect(blocked.status).toBe("invalid");

        // 5. replace-unchanged reverts edits that returned to prior baseline.
        engine.resolveConflict("name", "external");
        engine.setValue("name", "Temp");
        engine.setValue("name", "Bob");
        await engine.reload({
            entity: { name: "Charlie", evil: "x", items: [] },
            policy: "replace-unchanged",
        });
        expect(engine.getValue("name")).toBe("Charlie");
        expect(engine.field("name").get().dirty).toBe(false);

        // 6. Resumed arrays allocate unique RowKeys without duplicating #k1.
        engine
            .array("items")
            .append({ visibleField: "r1", secret: "", renamed: "" });
        engine
            .array("items")
            .append({ visibleField: "r2", secret: "", renamed: "" });
        const exported = engine.exportState();
        engine.dispose();

        const resumed = createFormEngine({
            schema,
            registry: reg,
            resume: exported,
        });
        resumed
            .array("items")
            .append({ visibleField: "r3", secret: "", renamed: "" });
        const keys = resumed.array("items").get().rows;
        expect(new Set(keys).size).toBe(keys.length);
        resumed.dispose();
    });

    it("enforces timeout abort on hanging targets, isolates terminal hooks, preserves uncovered edits, and reconciles snapshots", async () => {
        const badHookPlugin = definePlugin("x-bad-hook", {
            setup(api) {
                api.submission.on("success", () => {
                    throw new Error("terminal hook exploded");
                });
                return {};
            },
        });
        const reg = createRegistry()
            .plugin(badHookPlugin)
            .evaluator("x-show-extra", {
                id: "x-show-extra",
                compile: () => (scope: { readonly values: unknown }) =>
                    (scope.values as Record<string, unknown> | undefined)
                        ?.showExtra === true,
                collectDeps: () => ["/showExtra"],
            });
        let targetMode: "hang" | "entity" | "fail-reconcile" = "hang";
        reg.submitTarget("save", async () => {
            if (targetMode === "hang") {
                return await new Promise<never>(() => {});
            }
            if (targetMode === "fail-reconcile") {
                throw new Error("Network lost");
            }
            return {
                entity: {
                    title: "Server Title",
                    hiddenNote: "server-hidden",
                    showExtra: false,
                    extra: "",
                },
            };
        });
        reg.entitySource(
            "checkStatus",
            async () =>
                ({
                    status: "confirmed",
                }) as unknown as Json,
        );

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "submit-hardening",
            submission: {
                targetId: "save",
                reconcileTargetId: "checkStatus",
                timeoutMs: 30,
            } as NonNullable<FormSchema["submission"]>,
            structure: [
                { kind: "field", id: "title", fieldType: "text" },
                {
                    kind: "field",
                    id: "hiddenNote",
                    fieldType: "text",
                    conditions: { visible: false },
                    whenHidden: "exclude",
                },
                {
                    kind: "field",
                    id: "showExtra",
                    fieldType: "boolean",
                    defaultValue: false,
                },
                {
                    kind: "field",
                    id: "extra",
                    fieldType: "text",
                    conditions: {
                        visible: { lang: "x-show-extra", expr: true },
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: {
                title: "Initial",
                hiddenNote: "initial-hidden",
                showExtra: false,
                extra: "",
            },
        });

        // 1. Hanging target aborts at timeoutMs and unlocks the form.
        const timedOut = await engine.submit();
        expect(timedOut).toEqual({
            status: "aborted",
            reason: "timeout",
            reconciliationId: "rec_1",
        });
        expect(engine.getFormState().submitting).toBe(false);

        // 2. Async component validator is awaited during submit and blocks when invalid.
        let observedTrigger: string | undefined;
        const unregComp = engine
            .field("title")
            .onValidate("async-comp", async ({ trigger }) => {
                observedTrigger = trigger;
                await Promise.resolve();
                return [{ message: "Component says no", severity: "error" }];
            });
        const invalidComp = await engine.submit();
        expect(observedTrigger).toBe("submit");
        expect(invalidComp.status).toBe("invalid");
        unregComp();
        engine.field("title").report("async-comp", null);
        engine.validate("title");

        // 3. Successful response entity preserves edits to uncovered/excluded fields,
        // and throwing terminal success hook does not reject submit().
        targetMode = "entity";
        engine.setValue("title", "Edited");
        engine.setValue("hiddenNote", "unsent-local-edit");
        const okRes = await engine.submit();
        expect(okRes.status).toBe("ok");
        expect(engine.getValue("title")).toBe("Server Title");
        expect(engine.getValue("hiddenNote")).toBe("unsent-local-edit");
        expect(engine.field("hiddenNote").get().dirty).toBe(true);

        // 4. Reconciliation without entity acknowledges the submitted snapshot, not later edits.
        targetMode = "fail-reconcile";
        engine.setValue("title", "SubmittedV2");
        const failed = await engine.submit();
        expect(failed.status).toBe("error");
        const recId =
            failed.status === "error" ? failed.reconciliationId : undefined;
        expect(recId).toBeDefined();
        engine.setValue("title", "PostSubmitV3");
        const recRes = await engine.reconcileSubmit(recId!);
        expect(recRes.status).toBe("confirmed");
        expect(engine.getValue("title")).toBe("PostSubmitV3");
        expect(engine.field("title").get().dirty).toBe(true);

        // 5. applyExternal schedules dependency processing (visibility recomputes).
        expect(engine.field("extra").get().visible).toBe(false);
        engine.applyExternal([{ path: "showExtra", op: "set", value: true }]);
        expect(engine.field("extra").get().visible).toBe(true);

        engine.dispose();
    });

    it("acknowledges removed array rows on submit and preserves uncovered array removals on response entity", async () => {
        const reg = createRegistry();
        let respondWithEntity = false;
        reg.submitTarget("save", async () =>
            respondWithEntity
                ? {
                      entity: {
                          title: "Saved",
                          items: [{ label: "kept" }],
                      },
                  }
                : {},
        );
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "array-ack-removal",
            submission: { targetId: "save" },
            structure: [
                { kind: "field", id: "title", fieldType: "text" },
                {
                    kind: "array",
                    id: "items",
                    item: {
                        kind: "group",
                        id: "item",
                        children: [
                            { kind: "field", id: "label", fieldType: "text" },
                        ],
                    },
                },
                {
                    kind: "array",
                    id: "hiddenItems",
                    conditions: { visible: false },
                    whenHidden: "exclude",
                    item: {
                        kind: "group",
                        id: "hiddenItem",
                        children: [
                            { kind: "field", id: "label", fieldType: "text" },
                        ],
                    },
                },
            ],
        };
        const engine = createFormEngine({
            schema,
            registry: reg,
            values: {
                title: "Init",
                items: [{ label: "kept" }, { label: "removed" }],
                hiddenItems: [{ label: "h1" }, { label: "h2" }],
            },
        });

        engine.array("items").remove(1);
        expect(engine.getFormState().dirty).toBe(true);
        const res1 = await engine.submit();
        expect(res1.status).toBe("ok");
        expect(engine.getValue("items")).toEqual([{ label: "kept" }]);
        expect(engine.getFormState().dirty).toBe(false);

        // Remove row from excluded/uncovered array while submitting with response entity
        // that also canonicalizes an edited object-array cell.
        respondWithEntity = true;
        engine.setValue("title", "Updated");
        engine.setValue("items[0].label", "local-edit");
        engine.array("hiddenItems").remove(1);
        const res2 = await engine.submit();
        expect(res2.status).toBe("ok");
        expect(engine.getValue("title")).toBe("Saved");
        expect(engine.getValue("items[0].label")).toBe("kept");
        expect(engine.field("items[0].label").get().dirty).toBe(false);
        expect(engine.getValue("hiddenItems")).toEqual([{ label: "h1" }]);
        engine.dispose();
    });

    it("preserves mid-load edits across dynamic schema wait, matches reordered response rows by id, preserves loading phase on cancelled submit, and supports literal serializeAs '*'", async () => {
        const reg = createRegistry();
        let resolveDynamic!: (nodes: FormSchema["structure"]) => void;
        let resolveLoad!: (entity: Json) => void;
        reg.entitySource("slowEntity", () => {
            return new Promise<Json>((resolve) => {
                resolveLoad = resolve;
            });
        });
        reg.schemaSource("slowDyn", () => {
            return new Promise<FormSchema["structure"]>((resolve) => {
                resolveDynamic = resolve;
            });
        });
        reg.submitTarget("reorderTarget", async () => ({
            entity: {
                "*": "star-saved",
                rows: [
                    { id: "b", name: "B-server" },
                    { id: "a", name: "A-server" },
                ],
            },
        }));

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "round2-load-submit",
            load: { entitySourceId: "slowEntity", paramKey: "id" },
            submission: {
                targetId: "reorderTarget",
            },
            structure: [
                {
                    kind: "field",
                    id: "starField",
                    fieldType: "text",
                    serializeAs: "*",
                },
                { kind: "field", id: "kind", fieldType: "text" },
                {
                    kind: "dynamic-group",
                    id: "extra",
                    dataScope: true,
                    discriminator: "/kind",
                    schemaSourceId: "slowDyn",
                    orphanPolicy: "discard",
                },
                {
                    kind: "array",
                    id: "rows",
                    item: {
                        kind: "group",
                        id: "row",
                        children: [
                            { kind: "field", id: "id", fieldType: "text" },
                            { kind: "field", id: "name", fieldType: "text" },
                            {
                                kind: "field",
                                id: "privateNote",
                                fieldType: "text",
                                conditions: { visible: false },
                                whenHidden: "exclude",
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: reg,
            context: { id: "1" },
        });
        expect(engine.getFormState().phase).toBe("loading");

        // Cancelling submit while still loading must keep phase === "loading".
        const submitDuringLoad = engine.submit();
        engine.cancelSubmit();
        const abortedRes = await submitDuringLoad;
        expect(abortedRes).toEqual({ status: "aborted", reason: "cancelled" });
        expect(engine.getFormState().phase).toBe("loading");

        // Finish entity load; dynamic-group schema load is now pending.
        resolveLoad({
            "*": "star-init",
            kind: "ext",
            extra: { dynField: "from-server" },
            rows: [
                { id: "a", name: "A", privateNote: "note-a" },
                { id: "b", name: "B", privateNote: "note-b" },
            ],
        });
        await Promise.resolve();
        await Promise.resolve();

        // User edits starField while dynamic schema is still pending.
        engine.setValue("starField", "mid-load-edit");
        resolveDynamic([{ kind: "field", id: "dynField", fieldType: "text" }]);
        await engine.ready;
        expect(engine.getFormState().phase).toBe("ready");
        expect(engine.getValue("starField")).toBe("mid-load-edit");
        expect(engine.getValue("extra.dynField")).toBe("from-server");

        // Edit excluded privateNote on row "a" (index 0); server returns rows reordered [b, a].
        engine.setValue("rows[0].privateNote", "edited-a-note");
        const submitRes = await engine.submit();
        expect(submitRes.status).toBe("ok");
        expect(engine.getValue("starField")).toBe("star-saved");
        // Row "a" moved to index 1 and kept its edited privateNote; row "b" at index 0 was NOT overwritten.
        expect(engine.getValue("rows[0].id")).toBe("b");
        expect(engine.getValue("rows[0].privateNote")).not.toBe(
            "edited-a-note",
        );
        expect(engine.getValue("rows[1].id")).toBe("a");
        expect(engine.getValue("rows[1].privateNote")).toBe("edited-a-note");
        engine.dispose();
    });

    it("resolves nested array row identity on response entity and acknowledges empty-baseline excluded rows", async () => {
        const reg = createRegistry();
        reg.submitTarget("save-nested", async () => ({
            ok: true,
            entity: {
                orders: [
                    {
                        id: "o1",
                        lines: [
                            { id: "l2", sku: "SKU-2" },
                            { id: "l1", sku: "SKU-1" },
                        ],
                    },
                ],
            },
        }));

        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "nested-row-identity-and-empty-baseline",
            submission: {
                targetId: "save-nested",
                mode: "patch",
            },
            structure: [
                {
                    kind: "array",
                    id: "orders",
                    item: {
                        kind: "group",
                        id: "order",
                        children: [
                            { kind: "field", id: "id", fieldType: "text" },
                            {
                                kind: "array",
                                id: "lines",
                                item: {
                                    kind: "group",
                                    id: "line",
                                    children: [
                                        {
                                            kind: "field",
                                            id: "id",
                                            fieldType: "text",
                                        },
                                        {
                                            kind: "field",
                                            id: "sku",
                                            fieldType: "text",
                                        },
                                        {
                                            kind: "field",
                                            id: "privateNote",
                                            fieldType: "text",
                                            conditions: { visible: false },
                                            whenHidden: "exclude",
                                        },
                                    ],
                                },
                            },
                        ],
                    },
                },
            ],
        };

        const engine = createFormEngine({
            schema,
            registry: reg,
            values: {
                orders: [
                    {
                        id: "o1",
                        lines: [
                            { id: "l1", sku: "SKU-1", privateNote: "n1" },
                            { id: "l2", sku: "SKU-2", privateNote: "n2" },
                        ],
                    },
                ],
            },
        });
        await engine.ready;

        // Edit excluded nested cell on l1 (index 0); response swaps lines to [l2, l1].
        engine.setValue("orders[0].lines[0].privateNote", "l1-edited");
        engine.setValue("orders[0].lines[0].sku", "SKU-1-upd");
        const res1 = await engine.submit();
        expect(res1.status).toBe("ok");
        expect(engine.getValue("orders[0].lines[0].id")).toBe("l2");
        expect(engine.getValue("orders[0].lines[0].privateNote")).not.toBe(
            "l1-edited",
        );
        expect(engine.getValue("orders[0].lines[1].id")).toBe("l1");
        expect(engine.getValue("orders[0].lines[1].privateNote")).toBe(
            "l1-edited",
        );

        // Append `{}` to empty-baseline `items` where all fields are excluded;
        // submitting acknowledges the row so it is no longer dirty on subsequent patch.
        const reg2 = createRegistry();
        const itemPayloads: Json[] = [];
        reg2.submitTarget("save-items", async ({ payload }) => {
            itemPayloads.push(payload);
            return { ok: true };
        });
        const itemsEngine = createFormEngine({
            schema: {
                schemaVersion: "0.1",
                formId: "empty-baseline-excluded-row",
                submission: { targetId: "save-items", mode: "patch" },
                structure: [
                    {
                        kind: "array",
                        id: "items",
                        item: {
                            kind: "group",
                            id: "item",
                            children: [
                                {
                                    kind: "field",
                                    id: "secret",
                                    fieldType: "text",
                                    conditions: { visible: false },
                                    whenHidden: "exclude",
                                },
                            ],
                        },
                    },
                ],
            },
            registry: reg2,
            values: { items: [] },
        });
        await itemsEngine.ready;
        itemsEngine.array("items").append({});
        expect(itemsEngine.getFormState().dirty).toBe(true);
        const res2 = await itemsEngine.submit();
        expect(res2.status).toBe("ok");
        expect(itemPayloads[0]).toEqual({ items: [{}] });
        expect(itemsEngine.getFormState().dirty).toBe(false);
        expect(itemsEngine.serialize({ mode: "patch" })).toEqual({});

        engine.dispose();
        itemsEngine.dispose();
    });

    it("handles post-target inbound transformer failure without failing accepted save, rejects fallback after id mismatch, and follows parent row identity for excluded nested arrays", async () => {
        // 1. Post-target inbound transformer throw preserves accepted save.
        const reg1 = createRegistry();
        let throwInbound = false;
        reg1.entitySource("noopEntity", async () => ({ title: "init" }));
        reg1.inboundTransformer("badInbound", (_raw, mapped) => {
            if (throwInbound) throw new Error("inbound boom");
            return mapped;
        });
        reg1.submitTarget("acceptTarget", async () => ({
            ok: true,
            entity: { title: "server-title" },
        }));
        const e1 = createFormEngine({
            schema: {
                schemaVersion: "0.1",
                formId: "post-target-inbound-fail",
                load: {
                    entitySourceId: "noopEntity",
                    paramKey: "id",
                    transformerId: "badInbound",
                },
                submission: { targetId: "acceptTarget", mode: "patch" },
                structure: [{ kind: "field", id: "title", fieldType: "text" }],
            },
            registry: reg1,
            values: { title: "init" },
        });
        await e1.ready;
        e1.setValue("title", "edited");
        throwInbound = true;
        const r1 = await e1.submit();
        expect(r1.status).toBe("ok");
        expect(e1.getFormState().phase).toBe("submitted");
        expect(e1.getFormState().dirty).toBe(false);
        e1.dispose();

        // 2. Missing `id` does NOT fall back to covered `name` match (records conflict instead),
        //    and excluded nested array follows parent row identity across reorder.
        const reg2 = createRegistry();
        reg2.submitTarget("save-orders", async () => ({
            ok: true,
            entity: {
                rows: [{ id: "b", name: "Same" }],
                orders: [
                    { id: "o2", title: "Two" },
                    { id: "o1", title: "One" },
                ],
            },
        }));
        const e2 = createFormEngine({
            schema: {
                schemaVersion: "0.1",
                formId: "strict-id-and-nested-excluded-array",
                submission: { targetId: "save-orders", mode: "patch" },
                structure: [
                    {
                        kind: "array",
                        id: "rows",
                        item: {
                            kind: "group",
                            id: "row",
                            children: [
                                {
                                    kind: "field",
                                    id: "id",
                                    fieldType: "text",
                                    conditions: { visible: false },
                                    whenHidden: "exclude",
                                },
                                {
                                    kind: "field",
                                    id: "name",
                                    fieldType: "text",
                                },
                                {
                                    kind: "field",
                                    id: "privateNote",
                                    fieldType: "text",
                                    conditions: { visible: false },
                                    whenHidden: "exclude",
                                },
                            ],
                        },
                    },
                    {
                        kind: "array",
                        id: "orders",
                        item: {
                            kind: "group",
                            id: "order",
                            children: [
                                { kind: "field", id: "id", fieldType: "text" },
                                {
                                    kind: "field",
                                    id: "title",
                                    fieldType: "text",
                                },
                                {
                                    kind: "array",
                                    id: "hiddenTags",
                                    conditions: { visible: false },
                                    whenHidden: "exclude",
                                    item: {
                                        kind: "field",
                                        id: "tag",
                                        fieldType: "text",
                                    },
                                },
                            ],
                        },
                    },
                ],
            },
            registry: reg2,
            values: {
                rows: [
                    { id: "a", name: "Same", privateNote: "a0" },
                    { id: "b", name: "Same", privateNote: "b0" },
                ],
                orders: [
                    { id: "o1", title: "One", hiddenTags: ["t1"] },
                    { id: "o2", title: "Two", hiddenTags: ["t2"] },
                ],
            },
        });
        await e2.ready;
        e2.setValue("rows[0].privateNote", "a-edited");
        e2.setValue("rows[0].name", "Same");
        e2.setValue("orders[0].title", "One-upd");
        e2.setValue("orders[0].hiddenTags", ["t1-edited"]);
        const r2 = await e2.submit();
        expect(r2.status).toBe("ok");
        // Row "a" was absent from response -> must NOT apply "a-edited" onto row "b";
        // must record a conflict on `rows` instead.
        expect(e2.getFormState().conflictCount).toBe(1);
        expect(e2.field("rows").get().conflict?.path).toBe("rows");
        // Excluded nested array `hiddenTags` followed order "o1" to index 1.
        expect(e2.getValue("orders[0].id")).toBe("o2");
        expect(e2.getValue("orders[0].hiddenTags")).not.toEqual(["t1-edited"]);
        expect(e2.getValue("orders[1].id")).toBe("o1");
        expect(e2.getValue("orders[1].hiddenTags")).toEqual(["t1-edited"]);
        e2.dispose();

        // 4. Two local rows without `id` sharing the same covered `name` when the
        //    response contains only one row must treat covered-field matching as
        //    ambiguous and record a conflict rather than replaying row A's
        //    excluded `privateNote` onto the single response row.
        const reg3 = createRegistry().submitTarget("ambig-no-id", () => ({
            status: "ok",
            entity: {
                rows: [{ name: "Same" }],
            },
        }));
        const e3 = createFormEngine({
            schema: {
                schemaVersion: "0.1",
                formId: "ambig-no-id-form",
                submission: { targetId: "ambig-no-id" },
                structure: [
                    {
                        kind: "array",
                        id: "rows",
                        item: {
                            kind: "group",
                            id: "row",
                            children: [
                                {
                                    kind: "field",
                                    id: "name",
                                    fieldType: "text",
                                },
                                {
                                    kind: "field",
                                    id: "privateNote",
                                    fieldType: "text",
                                    conditions: { visible: false },
                                    whenHidden: "exclude",
                                },
                            ],
                        },
                    },
                ],
            },
            registry: reg3,
            values: {
                rows: [
                    { name: "Same", privateNote: "a0" },
                    { name: "Same", privateNote: "b0" },
                ],
            },
        });
        await e3.ready;
        e3.setValue("rows[0].privateNote", "a-edited");
        const r3 = await e3.submit();
        expect(r3.status).toBe("ok");
        expect(e3.getFormState().conflictCount).toBe(1);
        expect(e3.field("rows").get().conflict?.path).toBe("rows");
        expect(e3.getValue("rows")).toEqual([
            { name: "Same", privateNote: "a-edited" },
            { name: "Same", privateNote: "b0" },
        ]);
        e3.dispose();
    });
});
