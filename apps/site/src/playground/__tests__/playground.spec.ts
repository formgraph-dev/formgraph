import { REDACTED_MARKER } from "@formgraph/devtools";
import { createFormEngine } from "@formgraph/engine";
import { solveGridLayout } from "@formgraph/layout-web";
import type { FormSchema } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    applyContainerColumns,
    applyContainerTracks,
    applyDropOnContainer,
    applyDropOnNode,
    arrayDraftToNode,
    builderDraftToNode,
    computeContainerDropGeometry,
    computeRowTrailingSpaces,
    contentDraftToNode,
    createDesignSchema,
    createNewFieldDraft,
    createNewNode,
    deleteSchemaNode,
    duplicateNode,
    duplicateSchemaNode,
    extractContainerColumns,
    findNodeAtPath,
    groupDraftToNode,
    insertSchemaNode,
    moveSchemaNode,
    nodeToArrayDraft,
    nodeToBuilderDraft,
    nodeToContentDraft,
    nodeToGroupDraft,
    parseSchemaForBuilder,
    reorderSchemaNode,
    resizeSchemaNodeSpan,
    swapSchemaNodes,
    updateSchemaJsonWithNodes,
    updateSchemaNodeAtPath,
    validateBuilderId,
} from "../builderModel";
import {
    buildPlaygroundRegistry,
    DEFAULT_PROVIDERS,
    DEFAULT_SUBMIT_CONFIG,
    DEFAULT_VALIDATION_SOURCES,
    type MockSubmitConfig,
    type SubmissionRecord,
} from "../dataSources";
import {
    buildSchemaNotices,
    getHighestSeverity,
    summarizeNoticesByNode,
} from "../notices";
import {
    formatPresetSchema,
    getPresetById,
    PLAYGROUND_PRESETS,
} from "../presets";
import { validatePlaygroundSchema } from "../validateSchema";
import {
    clampZoom,
    computeFitToScreenZoom,
    computeFitZoom,
    resolveActiveLayoutBreakpoint,
    resolveLogicalWidth,
} from "../viewport";

describe("Playground presets, validation, data sources, builder, and debugger", () => {
    it("validates and compiles every built-in preset cleanly", () => {
        const registry = buildPlaygroundRegistry({
            providers: DEFAULT_PROVIDERS,
            validationSources: DEFAULT_VALIDATION_SOURCES,
            getSubmitConfig: () => DEFAULT_SUBMIT_CONFIG,
            onSubmission: () => {},
        });

        for (const preset of PLAYGROUND_PRESETS) {
            const text = formatPresetSchema(preset.schema);
            const result = validatePlaygroundSchema(text, registry);
            expect(result.ok).toBe(true);
            expect(result.parseError).toBeUndefined();
            expect(
                result.diagnostics.filter((d) => d.code.startsWith("E_")),
            ).toHaveLength(0);
        }
    });

    it("compiles every built-in preset in Edit mode via createDesignSchema without a registry", () => {
        for (const preset of PLAYGROUND_PRESETS) {
            const design = createDesignSchema(preset.schema);
            const engine = createFormEngine({
                schema: design.schema,
                onMissingPlugin: "warning",
            });
            expect(engine.schema.formId).toBe(preset.schema.formId);
            engine.dispose();
        }

        // Edit Mode clears allowLinearJump: false so unvisited steps remain editable.
        const lockedWizard: FormSchema = {
            schemaVersion: "1.0",
            formId: "locked-wizard",
            pluginOptions: { "wizard@1": { allowLinearJump: false } },
            nodes: [
                {
                    kind: "group",
                    id: "s1",
                    pluginOptions: { "wizard@1": { step: true } },
                    nodes: [{ kind: "field", id: "a", fieldType: "text" }],
                },
                {
                    kind: "group",
                    id: "s2",
                    pluginOptions: { "wizard@1": { step: true } },
                    nodes: [{ kind: "field", id: "b", fieldType: "text" }],
                },
            ],
        };
        const designLocked = createDesignSchema(lockedWizard);
        expect(
            (
                designLocked.schema.pluginOptions?.["wizard@1"] as
                    | { allowLinearJump?: boolean }
                    | undefined
            )?.allowLinearJump,
        ).toBe(true);
    });

    it("reports JSON syntax errors and invalid schema diagnostics without throwing", () => {
        const registry = buildPlaygroundRegistry({
            providers: DEFAULT_PROVIDERS,
            validationSources: DEFAULT_VALIDATION_SOURCES,
            getSubmitConfig: () => DEFAULT_SUBMIT_CONFIG,
            onSubmission: () => {},
        });

        const syntaxErr = validatePlaygroundSchema("{ broken json", registry);
        expect(syntaxErr.ok).toBe(false);
        expect(syntaxErr.parseError).toBeTruthy();

        const schemaErr = validatePlaygroundSchema(
            JSON.stringify({
                schemaVersion: "1.0",
                id: "bad",
                children: "nope",
            }),
            registry,
        );
        expect(schemaErr.ok).toBe(false);
        expect(schemaErr.diagnostics.length).toBeGreaterThan(0);
    });

    it("records accepted and rejected submissions via the mocked submitTarget", async () => {
        const recorded: SubmissionRecord[] = [];
        let submitCfg: MockSubmitConfig = {
            behavior: "accept",
            delayMs: 0,
            rejectPath: "/customerEmail",
            rejectMessage: "Already registered",
        };

        const registry = buildPlaygroundRegistry({
            providers: DEFAULT_PROVIDERS,
            validationSources: DEFAULT_VALIDATION_SOURCES,
            getSubmitConfig: () => submitCfg,
            onSubmission: (rec) => recorded.push(rec),
        });

        const orderPreset = getPresetById("order-form");
        const engine = createFormEngine({
            schema: orderPreset.schema,
            registry,
        });

        engine.setValue("customerName" as never, "Ada Lovelace");
        engine.setValue("customerEmail" as never, "ada@example.com");
        engine.setValue("shipping.street" as never, "123 Engine Way");

        // Order total computes 2 * 49 = 98
        expect(engine.getValue("orderTotal" as never)).toBe(98);

        const accepted = await engine.submit();
        expect(accepted.status).toBe("ok");
        expect(recorded).toHaveLength(1);
        expect(recorded[0]!.status).toBe("accepted");

        // Switch mock server to reject-field
        submitCfg = { ...submitCfg, behavior: "reject-field" };
        const rejected = await engine.submit();
        expect(rejected.status).not.toBe("ok");
        expect(recorded).toHaveLength(2);
        expect(recorded[1]!.status).toBe("rejected");

        engine.dispose();
    });

    it("supports custom provisioned validation sources and options providers", async () => {
        const registry = buildPlaygroundRegistry({
            providers: [
                {
                    id: "countries",
                    label: "Countries",
                    delayMs: 0,
                    options: [{ value: "jp", label: "Japan" }],
                },
                {
                    id: "cities",
                    label: "Cities",
                    delayMs: 0,
                    parentParam: "/country",
                    options: [{ value: "tyo", label: "Tokyo", parent: "jp" }],
                },
            ],
            validationSources: [
                {
                    id: "check-username",
                    label: "Username",
                    delayMs: 0,
                    takenValues: ["taken-user"],
                    errorMessage: "Username unavailable",
                },
            ],
            getSubmitConfig: () => ({ ...DEFAULT_SUBMIT_CONFIG, delayMs: 0 }),
            onSubmission: () => {},
        });

        const regPreset = getPresetById("registration");
        const engine = createFormEngine({
            schema: regPreset.schema,
            registry,
        });
        await engine.ready;

        engine.setValue("username" as never, "taken-user");
        engine.validate();
        await engine.awaitAsyncValidation();
        expect(
            engine
                .field("username")
                .get()
                .errors.some((n) => n.message === "Username unavailable"),
        ).toBe(true);

        engine.setValue("username" as never, "available-user");
        engine.validate();
        await engine.awaitAsyncValidation();
        expect(engine.field("username").get().notices).toHaveLength(0);

        engine.dispose();
    });

    it("redacts sensitive paths in the debug plugin snapshot", () => {
        const registry = buildPlaygroundRegistry({
            providers: DEFAULT_PROVIDERS,
            validationSources: DEFAULT_VALIDATION_SOURCES,
            getSubmitConfig: () => DEFAULT_SUBMIT_CONFIG,
            onSubmission: () => {},
        });

        const privacyPreset = getPresetById("privacy-redaction");
        const engine = createFormEngine({
            schema: privacyPreset.schema,
            registry,
            plugins: {
                debug: {
                    capture: {
                        values: true,
                        context: false,
                        notices: true,
                        diagnostics: true,
                    },
                    redact: {
                        values: ["/ssn", "/payment/card"],
                    },
                },
            },
        });

        const session = engine.debug.connect();
        const snap = session.snapshot();
        const ssnField = snap.fields.find((f) => f.path === "ssn");
        const cardField = snap.fields.find((f) => f.path === "payment.card");
        expect(ssnField?.value).toBe(REDACTED_MARKER);
        expect(cardField?.value).toBe(REDACTED_MARKER);
        session.disconnect();
        engine.dispose();
    });

    it("round-trips Visual Builder edits into valid FormGraph schemas", () => {
        const registry = buildPlaygroundRegistry({
            providers: DEFAULT_PROVIDERS,
            validationSources: DEFAULT_VALIDATION_SOURCES,
            getSubmitConfig: () => DEFAULT_SUBMIT_CONFIG,
            onSubmission: () => {},
        });

        const initialText = formatPresetSchema(
            getPresetById("order-form").schema,
        );
        const parsed = parseSchemaForBuilder(initialText);
        expect(parsed).not.toBeNull();

        const draft = createNewFieldDraft(
            "text",
            parsed!.nodes.map((n) => n.id),
        );
        const updatedText = updateSchemaJsonWithNodes(
            initialText,
            (_schema, children) => {
                children.push(builderDraftToNode({ ...draft, label: "Notes" }));
            },
        );
        expect(updatedText).not.toBeNull();

        const validated = validatePlaygroundSchema(updatedText!, registry);
        expect(validated.ok).toBe(true);
    });

    it("creates, duplicates, and round-trips group, step, array, and content nodes in Visual Builder", () => {
        const registry = buildPlaygroundRegistry({
            providers: DEFAULT_PROVIDERS,
            validationSources: DEFAULT_VALIDATION_SOURCES,
            getSubmitConfig: () => DEFAULT_SUBMIT_CONFIG,
            onSubmission: () => {},
        });

        const groupNode = createNewNode("group", []);
        const stepNode = createNewNode("step", [groupNode.id]);
        const arrayNode = createNewNode("array", [groupNode.id, stepNode.id]);
        const contentNode = createNewNode("content", [
            groupNode.id,
            stepNode.id,
            arrayNode.id,
        ]);

        const editedGroup = groupDraftToNode(
            {
                ...nodeToGroupDraft(groupNode)!,
                label: "Billing",
                step: true,
                columns: 2,
                layout: { spanSm: 6, order: 1 },
            },
            groupNode,
        );
        const editedContent = contentDraftToNode(
            {
                ...nodeToContentDraft(contentNode)!,
                tone: "warning",
                layout: { spanMd: 12 },
            },
            contentNode,
        );
        const editedArray = arrayDraftToNode(
            { ...nodeToArrayDraft(arrayNode)!, minItems: 1, maxItems: 5 },
            arrayNode,
        );
        expect(nodeToGroupDraft(editedGroup)?.columns).toBe(2);

        // Reducing itemTracks on an array item group clamps itemColumns to the new track count
        const clampedArray = arrayDraftToNode(
            {
                ...nodeToArrayDraft(arrayNode)!,
                itemTracks: 2,
                itemColumns: 4,
            },
            arrayNode,
        );
        expect(nodeToArrayDraft(clampedArray)?.itemTracks).toBe(2);
        expect(nodeToArrayDraft(clampedArray)?.itemColumns).toBe(2);

        // Preserve x-* extension entries in layout.columns across unrelated group edits
        const extGroup = {
            ...groupNode,
            layout: { columns: { sm: 2, "x-mode": "dense" } },
        } as unknown as typeof groupNode;
        const extDraft = nodeToGroupDraft(extGroup)!;
        const extEdited = groupDraftToNode(
            { ...extDraft, label: "Updated label" },
            extGroup,
        ) as unknown as { layout?: { columns?: Record<string, unknown> } };
        expect(extEdited.layout?.columns).toEqual({
            sm: 2,
            "x-mode": "dense",
        });
        expect(nodeToGroupDraft(editedGroup)?.layout).toEqual({
            spanXs: undefined,
            spanSm: 6,
            spanMd: undefined,
            spanLg: undefined,
            spanXl: undefined,
            order: 1,
        });
        const dup = duplicateNode(editedContent, [
            editedGroup.id,
            stepNode.id,
            editedArray.id,
            editedContent.id,
        ]);
        expect(dup.id).toBe(`${editedContent.id}Copy`);

        const schemaText = JSON.stringify({
            schemaVersion: "1.0",
            formId: "builder-rich-test",
            nodes: [editedGroup, stepNode, editedArray, editedContent, dup],
        });
        const validated = validatePlaygroundSchema(schemaText, registry);
        expect(validated.ok).toBe(true);
    });

    it("loads provider-backed country and cascading city options into ready state", async () => {
        const registry = buildPlaygroundRegistry({
            providers: DEFAULT_PROVIDERS.map((p) => ({ ...p, delayMs: 0 })),
            validationSources: DEFAULT_VALIDATION_SOURCES.map((s) => ({
                ...s,
                delayMs: 0,
            })),
            getSubmitConfig: () => DEFAULT_SUBMIT_CONFIG,
            onSubmission: () => {},
        });

        const registration = getPresetById("registration");
        const engine = createFormEngine({
            schema: registration.schema,
            registry,
        });

        await new Promise((r) => setTimeout(r, 30));

        const countryCtrl = engine.field("country");
        expect(countryCtrl.options?.get().status).toBe("ready");
        expect(countryCtrl.get().options?.map((o) => o.value)).toContain("us");

        engine.setValue("country" as never, "jp");
        await new Promise((r) => setTimeout(r, 30));

        const cityCtrl = engine.field("city");
        expect(cityCtrl.options?.get().status).toBe("ready");
        expect(cityCtrl.get().options?.map((o) => o.value)).toEqual([
            "tyo",
            "osa",
        ]);

        engine.dispose();
    });

    it("preserves unmodeled field properties when Visual Builder edits an existing node", () => {
        const registrationText = formatPresetSchema(
            getPresetById("registration").schema,
        );
        const parsed = parseSchemaForBuilder(registrationText);
        expect(parsed).not.toBeNull();

        const usernameNode = parsed!.nodes.find((n) => n.id === "username")!;
        const usernameDraft = nodeToBuilderDraft(usernameNode)!;
        const mergedUsername = builderDraftToNode(
            { ...usernameDraft, label: "Handle" },
            usernameNode,
        ) as unknown as Record<string, unknown>;

        expect(mergedUsername["label"]).toBe("Handle");
        expect(mergedUsername["minLength"]).toBe(3);
        expect(mergedUsername["asyncValidations"]).toBeDefined();

        const countryNode = parsed!.nodes.find((n) => n.id === "country")!;
        const countryDraft = nodeToBuilderDraft(countryNode)!;
        const mergedCountry = builderDraftToNode(
            { ...countryDraft, label: "Nation" },
            countryNode,
        ) as unknown as Record<string, unknown>;

        expect(mergedCountry["label"]).toBe("Nation");
        expect(mergedCountry["options"]).toEqual({
            source: "provider",
            providerId: "countries",
            trigger: "mount",
            dependsOn: [],
        });

        // Malformed structure entries return null instead of crashing.
        expect(
            parseSchemaForBuilder(
                JSON.stringify({ formId: "bad", nodes: [null] }),
            ),
        ).toBeNull();

        // Localized text, expression required/visible, and unedited static option metadata are preserved.
        const richNode = {
            kind: "field",
            id: "tier",
            fieldType: "choice",
            label: { default: "Tier", es: "Nivel" },
            description: { default: "Pick one" },
            conditions: {
                required: { lang: "json-logic", expr: { var: "/flag" } },
                visible: {
                    lang: "json-logic",
                    expr: { "==": [{ var: "/a" }, { var: "/b" }] },
                },
            },
            options: {
                source: "static",
                filter: { lang: "json-logic", expr: true },
                items: [
                    { value: 1, label: "One", disabled: true, group: "G1" },
                    { value: 2, label: "Two", meta: { badge: "new" } },
                ],
            },
        } as unknown as Parameters<typeof nodeToBuilderDraft>[0];

        const richDraft = nodeToBuilderDraft(richNode)!;
        expect(richDraft.visibleWhenPath).toBe("");
        const mergedRich = builderDraftToNode(
            { ...richDraft, id: "tier_v2" },
            richNode,
        ) as unknown as Record<string, unknown>;
        expect(mergedRich["label"]).toEqual({ default: "Tier", es: "Nivel" });
        expect(mergedRich["description"]).toEqual({ default: "Pick one" });
        expect(mergedRich["conditions"]).toEqual(richNode.conditions);
        expect(mergedRich["options"]).toEqual(
            (richNode as unknown as Record<string, unknown>)["options"],
        );

        // Renaming a static option label preserves typed values and item metadata.
        const renamedOption = builderDraftToNode(
            {
                ...richDraft,
                options: [
                    { value: "1", label: "Ones" },
                    { value: "2", label: "Two" },
                ],
            },
            richNode,
        ) as unknown as Record<string, unknown>;
        expect(renamedOption["options"]).toEqual({
            source: "static",
            filter: { lang: "json-logic", expr: true },
            items: [
                { value: 1, label: "Ones", disabled: true, group: "G1" },
                { value: 2, label: "Two", meta: { badge: "new" } },
            ],
        });

        // Editing a static option's value commits the new value while preserving metadata.
        const revaluedOption = builderDraftToNode(
            {
                ...richDraft,
                options: [
                    { value: "tier-1", label: "One" },
                    { value: "2", label: "Two" },
                ],
            },
            richNode,
        ) as unknown as Record<string, unknown>;
        expect(revaluedOption["options"]).toEqual({
            source: "static",
            filter: { lang: "json-logic", expr: true },
            items: [
                { value: "tier-1", label: "One", disabled: true, group: "G1" },
                { value: 2, label: "Two", meta: { badge: "new" } },
            ],
        });

        // Renaming a label preserves untouched items even when another option shares the slug.
        const collidingNode = {
            kind: "field",
            id: "tierCollision",
            fieldType: "choice",
            options: {
                source: "static",
                items: [
                    { value: 1, label: "One", disabled: true },
                    { value: "ones", label: "Two", meta: { badge: "new" } },
                ],
            },
        } as unknown as Parameters<typeof nodeToBuilderDraft>[0];
        const collidingDraft = nodeToBuilderDraft(collidingNode)!;
        const renamedColliding = builderDraftToNode(
            {
                ...collidingDraft,
                options: [
                    { value: "1", label: "Ones" },
                    { value: "ones", label: "Two" },
                ],
            },
            collidingNode,
        ) as unknown as Record<string, unknown>;
        expect(renamedColliding["options"]).toEqual({
            source: "static",
            items: [
                { value: 1, label: "Ones", disabled: true },
                { value: "ones", label: "Two", meta: { badge: "new" } },
            ],
        });

        // Editing only the visibility path preserves string "true" and null operands.
        const stringTrueVisibleNode = {
            kind: "field",
            id: "flagNote",
            fieldType: "text",
            conditions: {
                visible: {
                    lang: "json-logic",
                    expr: { "==": [{ var: "/flag" }, "true"] },
                },
            },
        } as unknown as Parameters<typeof nodeToBuilderDraft>[0];
        const stringTrueDraft = nodeToBuilderDraft(stringTrueVisibleNode)!;
        const pathEditedString = builderDraftToNode(
            { ...stringTrueDraft, visibleWhenPath: "/otherFlag" },
            stringTrueVisibleNode,
        ) as unknown as Record<string, unknown>;
        expect(pathEditedString["conditions"]).toEqual({
            visible: {
                lang: "json-logic",
                expr: { "==": [{ var: "/otherFlag" }, "true"] },
            },
        });

        const nullVisibleNode = {
            kind: "field",
            id: "emptyNote",
            fieldType: "text",
            conditions: {
                visible: {
                    lang: "json-logic",
                    expr: { "==": [{ var: "/choice" }, null] },
                },
            },
        } as unknown as Parameters<typeof nodeToBuilderDraft>[0];
        const nullDraft = nodeToBuilderDraft(nullVisibleNode)!;
        const pathEditedNull = builderDraftToNode(
            { ...nullDraft, visibleWhenPath: "/otherChoice" },
            nullVisibleNode,
        ) as unknown as Record<string, unknown>;
        expect(pathEditedNull["conditions"]).toEqual({
            visible: {
                lang: "json-logic",
                expr: { "==": [{ var: "/otherChoice" }, null] },
            },
        });
    });

    it("validates builder IDs and preserves empty IDs and label spaces while editing", () => {
        expect(validateBuilderId("")).toBe("ID is required");
        expect(validateBuilderId("   ", { label: "Form ID" })).toBe(
            "Form ID is required",
        );
        expect(validateBuilderId("bad id")).toContain("cannot contain spaces");
        expect(validateBuilderId("a/b")).toContain("cannot contain spaces");
        expect(validateBuilderId("foo!", { label: "ID" })).toContain(
            "may only use",
        );
        expect(
            validateBuilderId("email", { siblingIds: ["name", "email"] }),
        ).toBe('Duplicate ID "email"');
        expect(
            validateBuilderId("customer_email-1", { siblingIds: ["name"] }),
        ).toBeUndefined();

        const draft = createNewFieldDraft("text", []);
        const edited = builderDraftToNode({
            ...draft,
            id: "",
            label: "First ",
        });
        expect(edited.id).toBe("");
        expect((edited as { readonly label?: string }).label).toBe("First ");
    });

    it("reorders top-level and nested nodes and resizes node column spans", () => {
        const orderJson = formatPresetSchema(
            getPresetById("order-form").schema,
        );
        const reorderedTop = reorderSchemaNode(
            orderJson,
            [],
            "customerEmail",
            "customerName",
        );
        expect(reorderedTop).not.toBeNull();
        const topParsed = parseSchemaForBuilder(reorderedTop!)!;
        const nameIdx = topParsed.nodes.findIndex(
            (n) => n.id === "customerName",
        );
        const emailIdx = topParsed.nodes.findIndex(
            (n) => n.id === "customerEmail",
        );
        expect(emailIdx).toBe(nameIdx - 1);

        const reorderedNested = reorderSchemaNode(
            orderJson,
            ["items"],
            "qty",
            "name",
        );
        expect(reorderedNested).not.toBeNull();
        const nestedParsed = JSON.parse(reorderedNested!) as {
            nodes: Array<Record<string, unknown>>;
        };
        const itemsNode = nestedParsed.nodes.find((n) => n["id"] === "items");
        expect(itemsNode).toBeDefined();
        const itemChildren = (
            itemsNode!["item"] as { nodes: Array<{ id: string }> }
        ).nodes;
        expect(itemChildren[0]?.id).toBe("qty");

        const resized = resizeSchemaNodeSpan(orderJson, ["customerName"], 6);
        expect(resized).not.toBeNull();
        const resizedNode = parseSchemaForBuilder(resized!)!.nodes.find(
            (n) => n.id === "customerName",
        ) as unknown as { layout?: { span?: { sm?: number } } };
        expect(resizedNode.layout?.span?.sm).toBe(6);
    });

    it("round-trips LayoutHints placement and alignment fields in the visual builder", () => {
        const order = parseSchemaForBuilder(
            formatPresetSchema(getPresetById("order-form").schema),
        )!;
        const nameNode = order.nodes.find((n) => n.id === "customerName")!;
        const draft = nodeToBuilderDraft(nameNode)!;

        const updated = builderDraftToNode(
            {
                ...draft,
                layout: {
                    spanSm: 4,
                    startSm: 9,
                    newRow: true,
                    justify: "end",
                    align: "center",
                    order: 2,
                },
            },
            nameNode,
        );
        expect(
            (updated as unknown as Record<string, unknown>)["layout"],
        ).toEqual({
            span: { sm: 4 },
            start: { sm: 9 },
            newRow: true,
            justify: "end",
            align: "center",
            order: 2,
        });

        const roundTripped = nodeToBuilderDraft(updated)!;
        expect(roundTripped.layout).toEqual({
            spanXs: undefined,
            spanSm: 4,
            spanMd: undefined,
            spanLg: undefined,
            spanXl: undefined,
            startXs: undefined,
            startSm: 9,
            startMd: undefined,
            startLg: undefined,
            startXl: undefined,
            newRow: true,
            justify: "end",
            align: "center",
            order: 2,
        });

        const cleared = builderDraftToNode(
            { ...roundTripped, layout: {} },
            updated,
        ) as unknown as Record<string, unknown>;
        expect(cleared["layout"]).toBeUndefined();
    });

    it("strips incompatible properties when changing a field type to date-time", () => {
        const order = parseSchemaForBuilder(
            formatPresetSchema(getPresetById("order-form").schema),
        )!;
        const boolNode = order.nodes.find((n) => n.id === "needsShipping")!;
        const draft = nodeToBuilderDraft(boolNode)!;
        const converted = builderDraftToNode(
            { ...draft, fieldType: "date-time" },
            boolNode,
        ) as unknown as Record<string, unknown>;
        expect(converted["fieldType"]).toBe("date-time");
        expect(converted["defaultValue"]).toBeUndefined();
        expect(converted["granularity"]).toBe("date");
    });

    it("reports unknown outbound transformer IDs during schema validation", () => {
        const registry = buildPlaygroundRegistry({
            providers: DEFAULT_PROVIDERS,
            validationSources: DEFAULT_VALIDATION_SOURCES,
            getSubmitConfig: () => DEFAULT_SUBMIT_CONFIG,
            onSubmission: () => {},
        });
        const order = structuredClone(
            getPresetById("order-form").schema,
        ) as unknown as Record<string, unknown>;
        order["submission"] = {
            ...(order["submission"] as Record<string, unknown>),
            transformerId: "missing-transformer",
        };
        const res = validatePlaygroundSchema(JSON.stringify(order), registry);
        expect(res.ok).toBe(false);
        expect(res.diagnostics.length).toBeGreaterThan(0);
    });

    it("exercises map options, effects, overridable computed totals, and redaction in full-showcase preset", () => {
        const registry = buildPlaygroundRegistry({
            providers: DEFAULT_PROVIDERS,
            validationSources: DEFAULT_VALIDATION_SOURCES,
            getSubmitConfig: () => ({ ...DEFAULT_SUBMIT_CONFIG, delayMs: 0 }),
            onSubmission: () => {},
        });
        const showcase = getPresetById("full-showcase");
        const engine = createFormEngine({
            schema: showcase.schema,
            registry,
            plugins: {
                debug: {
                    capture: {
                        values: true,
                        context: false,
                        notices: true,
                        diagnostics: true,
                    },
                    redact: {
                        values: ["/ssn", "/payment/card"],
                    },
                },
            },
        });

        // Initial computed totals: (3 * 250) + (1 * 600) = 1350; contingency = 135; grandTotal = 1485
        expect(engine.getValue("subtotal" as never)).toBe(1350);
        expect(engine.getValue("contingency" as never)).toBe(135);
        expect(engine.getValue("grandTotal" as never)).toBe(1485);

        // Overridable computed field accepts user override and propagates to grandTotal
        engine.setValue("contingency" as never, 200);
        expect(engine.getValue("grandTotal" as never)).toBe(1550);

        // Map source + autoSelectSingle: switching department to "research" auto-selects "applied-ai"
        engine.setValue("department" as never, "research");
        expect(engine.getValue("grantTrack" as never)).toBe("applied-ai");

        // onSelect effect: selecting "enterprise" tier enables expeditedReview
        engine.setValue("tier" as never, "enterprise");
        expect(engine.getValue("expeditedReview" as never)).toBe(true);
        engine.setValue("expeditedReason" as never, "Urgent release");

        // Effect on change: disabling expeditedReview clears expeditedReason
        engine.setValue("expeditedReview" as never, false);
        expect(engine.getValue("expeditedReason" as never)).toBe("");

        // Debug redaction masks /ssn and /payment/card
        const session = engine.debug.connect();
        const snap = session.snapshot();
        const ssnField = snap.fields.find((f) => f.path === "ssn");
        const cardField = snap.fields.find((f) => f.path === "payment.card");
        expect(ssnField?.value).toBe(REDACTED_MARKER);
        expect(cardField?.value).toBe(REDACTED_MARKER);

        session.disconnect();
        engine.dispose();
    });

    it("round-trips scalar and responsive layout.columns for forms and groups", () => {
        const parsedResponsive = parseSchemaForBuilder(
            JSON.stringify({
                schemaVersion: "1.0",
                formId: "grid-demo",
                layout: { columns: { xs: 1, md: 3 } },
                nodes: [],
            }),
        );
        expect(parsedResponsive?.columns).toEqual({ xs: 1, md: 3 });

        const root: Record<string, unknown> = { formId: "grid-demo" };
        applyContainerColumns(root, { xs: 1, lg: 4 });
        expect(root["layout"]).toEqual({ columns: { xs: 1, lg: 4 } });
        expect(extractContainerColumns(root["layout"])).toEqual({
            xs: 1,
            lg: 4,
        });

        applyContainerColumns(root, 2);
        expect(root["layout"]).toEqual({ columns: 2 });

        applyContainerColumns(root, undefined);
        expect(root["layout"]).toBeUndefined();

        const group = createNewNode("group", []);
        const draft = nodeToGroupDraft(group)!;
        const updatedGroup = groupDraftToNode(
            { ...draft, columns: { xs: 1, sm: 2, xl: 4 } },
            group,
        );
        expect(nodeToGroupDraft(updatedGroup)?.columns).toEqual({
            xs: 1,
            sm: 2,
            xl: 4,
        });

        // Scalar ("all") span and start round-trip on fields and preserve scalar mode on drag-resize.
        const field = createNewNode("text", []);
        const fieldDraft = nodeToBuilderDraft(field)!;
        const scalarField = builderDraftToNode(
            {
                ...fieldDraft,
                layout: { spanAll: 6, startAll: 7, newRow: true },
            },
            field,
        );
        expect((scalarField as { layout?: unknown }).layout).toEqual({
            span: 6,
            start: 7,
            newRow: true,
        });
        expect(nodeToBuilderDraft(scalarField)?.layout?.spanAll).toBe(6);
        expect(nodeToBuilderDraft(scalarField)?.layout?.startAll).toBe(7);

        const resized = resizeSchemaNodeSpan(
            JSON.stringify({
                schemaVersion: "1.0",
                formId: "scalar-resize",
                nodes: [scalarField],
            }),
            [scalarField.id],
            8,
        );
        expect(JSON.parse(resized!).nodes[0].layout.span).toBe(8);

        // Custom tracks (24) and span "full" round-trip and resize clamping
        const fullField = builderDraftToNode(
            {
                ...nodeToBuilderDraft(field)!,
                layout: { spanXs: "full", spanMd: 18, startMd: 7 },
            },
            field,
        );
        expect((fullField as { layout?: unknown }).layout).toEqual({
            span: { xs: "full", md: 18 },
            start: { md: 7 },
        });
        expect(nodeToBuilderDraft(fullField)?.layout?.spanXs).toBe("full");
        expect(nodeToBuilderDraft(fullField)?.layout?.spanMd).toBe(18);

        const resized24 = resizeSchemaNodeSpan(
            JSON.stringify({
                schemaVersion: "1.0",
                formId: "tracks-24",
                layout: { tracks: 24 },
                nodes: [scalarField],
            }),
            [scalarField.id],
            18,
        );
        expect(JSON.parse(resized24!).nodes[0].layout.span).toBe(18);

        // Lowering container tracks clamps direct children's numeric span/start & columns, preserving "full"
        const containerDoc: Record<string, unknown> = {
            schemaVersion: "1.0",
            formId: "clamp-test",
            layout: { tracks: 24, columns: 6 },
            nodes: [fullField, scalarField],
        };
        applyContainerTracks(containerDoc, 5);
        expect(containerDoc["layout"]).toEqual({ tracks: 5, columns: 5 });
        const clampedNodes = containerDoc["nodes"] as Array<{
            layout?: Record<string, unknown>;
        }>;
        expect(clampedNodes[0]?.layout).toEqual({
            span: { xs: "full", md: 5 },
            start: { md: 5 },
        });

        // Renaming a group without changing tracks preserves child layouts
        const groupWithWideChild = {
            kind: "group",
            id: "grp",
            label: "Original",
            layout: { tracks: 5, columns: 4 },
            nodes: [
                {
                    kind: "field",
                    id: "f1",
                    fieldType: "text",
                    layout: { span: { md: 10 }, start: { md: 8 } },
                },
            ],
        } as unknown as Parameters<typeof nodeToGroupDraft>[0];
        const renamedGroup = groupDraftToNode(
            { ...nodeToGroupDraft(groupWithWideChild)!, label: "Renamed" },
            groupWithWideChild,
        ) as unknown as {
            nodes: Array<{ layout?: Record<string, unknown> }>;
        };
        expect(renamedGroup.nodes[0]?.layout).toEqual({
            span: { md: 10 },
            start: { md: 8 },
        });

        // Changing group tracks clamps both scalar and responsive columns from draft
        const wideGroup = {
            kind: "group",
            id: "wide",
            layout: { tracks: 24, columns: 8 },
            nodes: [],
        } as unknown as Parameters<typeof nodeToGroupDraft>[0];
        const narrowedScalar = groupDraftToNode(
            { ...nodeToGroupDraft(wideGroup)!, tracks: 5, columns: 8 },
            wideGroup,
        ) as unknown as { layout?: Record<string, unknown> };
        expect(narrowedScalar.layout).toEqual({ tracks: 5, columns: 5 });

        const narrowedResponsive = groupDraftToNode(
            {
                ...nodeToGroupDraft(wideGroup)!,
                tracks: 5,
                columns: { xs: 2, md: 12 },
            },
            wideGroup,
        ) as unknown as { layout?: Record<string, unknown> };
        expect(narrowedResponsive.layout).toEqual({
            tracks: 5,
            columns: { xs: 2, md: 5 },
        });

        // Switching between explicit 12 and Auto (undefined) preserves child layouts
        const explicit12Group = {
            kind: "group",
            id: "g12",
            layout: { tracks: 12 },
            nodes: [
                {
                    kind: "field",
                    type: "text",
                    id: "c1",
                    layout: { span: { md: 16 }, start: { md: 15 } },
                },
            ],
        } as unknown as Parameters<typeof nodeToGroupDraft>[0];
        const autoGroup = groupDraftToNode(
            { ...nodeToGroupDraft(explicit12Group)!, tracks: undefined },
            explicit12Group,
        ) as unknown as {
            layout?: Record<string, unknown>;
            nodes: Array<{ layout?: Record<string, unknown> }>;
        };
        expect(autoGroup.layout).toBeUndefined();
        expect(autoGroup.nodes[0]?.layout).toEqual({
            span: { md: 16 },
            start: { md: 15 },
        });

        const rootAutoDoc: Record<string, unknown> = {
            schemaVersion: "1.0",
            formId: "root-auto",
            layout: { tracks: 12 },
            nodes: [
                {
                    kind: "field",
                    type: "text",
                    id: "c1",
                    layout: { span: { md: 16 }, start: { md: 15 } },
                },
            ],
        };
        applyContainerTracks(rootAutoDoc, undefined);
        expect(rootAutoDoc["layout"]).toBeUndefined();
        expect(
            (
                rootAutoDoc["nodes"] as Array<{
                    layout?: Record<string, unknown>;
                }>
            )[0]?.layout,
        ).toEqual({ span: { md: 16 }, start: { md: 15 } });
        expect(clampedNodes[1]?.layout).toEqual({
            span: 5,
            start: 5,
            newRow: true,
        });

        // Moving a node into a narrower-track group clamps its numeric span/start
        const movedIntoNarrow = moveSchemaNode(
            JSON.stringify({
                schemaVersion: "1.0",
                formId: "move-clamp",
                layout: { tracks: 24 },
                nodes: [
                    fullField,
                    {
                        kind: "group",
                        id: "narrow",
                        layout: { tracks: 4 },
                        nodes: [],
                    },
                ],
            }),
            [],
            fullField.id,
            ["narrow"],
            0,
        );
        expect(movedIntoNarrow).not.toBeNull();
        const movedParsed = JSON.parse(movedIntoNarrow!.schemaText);
        expect(movedParsed.nodes[0].nodes[0].layout).toEqual({
            span: { xs: "full", md: 4 },
            start: { md: 4 },
        });
    });

    it("strips FormGraph logic in edit mode while tracking conditional paths", () => {
        const orderSchema = getPresetById("order-form").schema;
        const design = createDesignSchema(orderSchema);
        expect(design.conditionalPaths.has("shipping")).toBe(true);

        const engine = createFormEngine({ schema: design.schema });
        // Shipping group is visible even though needsShipping is not toggled on
        expect(engine.field("shipping.street").get().visible).toBe(true);
        // Validation does not block when conditions/rules are stripped
        expect(engine.field("customerName").get().required).toBe(false);
        engine.dispose();
    });

    it("supports drag-and-drop palette insertion, cross-container moves, duplication, and deletion", () => {
        const orderJson = formatPresetSchema(
            getPresetById("order-form").schema,
        );

        // Insert a palette field before customerEmail
        const inserted = applyDropOnNode(
            orderJson,
            [],
            "customerEmail",
            "before",
            { kind: "palette", addKind: "text" },
        );
        expect(inserted).not.toBeNull();
        const afterInsert = parseSchemaForBuilder(inserted!.schemaText)!;
        const newIdx = afterInsert.nodes.findIndex(
            (n) => n.id === inserted!.activePath[0],
        );
        const emailIdx = afterInsert.nodes.findIndex(
            (n) => n.id === "customerEmail",
        );
        expect(newIdx).toBe(emailIdx - 1);

        // Move the inserted node into the shipping group
        const moved = applyDropOnContainer(inserted!.schemaText, ["shipping"], {
            kind: "node",
            parentPath: [],
            nodeId: inserted!.activePath[0]!,
        });
        expect(moved).not.toBeNull();
        expect(moved!.activePath[0]).toBe("shipping");
        const foundMoved = findNodeAtPath(
            parseSchemaForBuilder(moved!.schemaText)!.nodes,
            moved!.activePath,
        );
        expect(foundMoved).not.toBeNull();

        // Prevent moving a group into itself
        expect(
            moveSchemaNode(moved!.schemaText, [], "shipping", ["shipping"], 0),
        ).toBeNull();

        // Duplicate and delete the moved node
        const duped = duplicateSchemaNode(moved!.schemaText, moved!.activePath);
        expect(duped).not.toBeNull();
        expect(duped!.duplicatedPath[0]).toBe("shipping");

        const deleted = deleteSchemaNode(
            duped!.schemaText,
            duped!.duplicatedPath,
        );
        expect(deleted).not.toBeNull();
        expect(
            findNodeAtPath(
                parseSchemaForBuilder(deleted!)!.nodes,
                duped!.duplicatedPath,
            ),
        ).toBeNull();

        // Direct insertSchemaNode at index 0
        const atZero = insertSchemaNode(deleted!, [], 0, "content");
        expect(atZero).not.toBeNull();
        expect(parseSchemaForBuilder(atZero!.schemaText)!.nodes[0]?.id).toBe(
            atZero!.insertedPath[0],
        );
    });

    it("computes logical breakpoint widths and zoom scaling accurately", () => {
        expect(resolveLogicalWidth("xs", 1200)).toBe(375);
        expect(resolveLogicalWidth("lg", 800)).toBe(1024);
        expect(resolveLogicalWidth("xl", 800)).toBe(1280);
        expect(resolveLogicalWidth("auto", 948)).toBe(900);

        expect(computeFitZoom(800, 1280)).toBeCloseTo(0.59, 2);
        expect(computeFitZoom(1400, 768)).toBe(1);
        expect(computeFitToScreenZoom(900, 600, 1024, 900)).toBeCloseTo(
            0.61,
            2,
        );
        expect(computeFitToScreenZoom(1200, 800, 375, 320)).toBe(1);
        expect(clampZoom(5)).toBe(2);
        expect(clampZoom(0.1)).toBe(0.25);

        expect(resolveActiveLayoutBreakpoint(375)).toBe("xs");
        expect(resolveActiveLayoutBreakpoint(640)).toBe("sm");
        expect(resolveActiveLayoutBreakpoint(768)).toBe("md");
        expect(resolveActiveLayoutBreakpoint(1024)).toBe("lg");
        expect(resolveActiveLayoutBreakpoint(1280)).toBe("xl");
    });

    it("resolves target data-scope collisions when moving nodes into or across transparent groups", () => {
        const schemaText = JSON.stringify({
            schemaVersion: "1.0",
            formId: "scope-move",
            nodes: [
                { kind: "field", id: "name", fieldType: "text", label: "Root" },
                {
                    kind: "group",
                    id: "source",
                    dataScope: true,
                    nodes: [
                        {
                            kind: "field",
                            id: "name",
                            fieldType: "text",
                            label: "Scoped",
                        },
                        {
                            kind: "group",
                            id: "transparentSub",
                            nodes: [
                                {
                                    kind: "field",
                                    id: "name",
                                    fieldType: "text",
                                    label: "Nested",
                                },
                            ],
                        },
                    ],
                },
                {
                    kind: "group",
                    id: "target",
                    nodes: [],
                },
            ],
        });

        // Moving source/name into empty transparent group `target` must avoid colliding with root `name`.
        const moved = moveSchemaNode(
            schemaText,
            ["source"],
            "name",
            ["target"],
            0,
        );
        expect(moved).not.toBeNull();
        expect(moved!.movedPath).toEqual(["target", "name1"]);

        // Moving transparentSub from `source` into root must rename its conflicting child `name`.
        const movedGroup = moveSchemaNode(
            moved!.schemaText,
            ["source"],
            "transparentSub",
            [],
            3,
        );
        expect(movedGroup).not.toBeNull();
        const parsed = JSON.parse(movedGroup!.schemaText) as {
            schemaVersion: "1.0";
            formId: string;
            nodes: Array<Record<string, unknown>>;
        };
        const engine = createFormEngine({ schema: parsed as never });
        expect(engine.field("name").get().visible).toBe(true);
        expect(engine.field("name1").get().visible).toBe(true);
        expect(engine.field("name2").get().visible).toBe(true);
        engine.dispose();
    });

    it("rejects conflicting sibling IDs and empty IDs in updateSchemaNodeAtPath", () => {
        const schemaText = JSON.stringify({
            schemaVersion: "1.0",
            formId: "rename-check",
            nodes: [
                { kind: "field", id: "a", fieldType: "text", label: "A" },
                { kind: "field", id: "b", fieldType: "text", label: "B" },
            ],
        });

        expect(
            updateSchemaNodeAtPath(schemaText, ["b"], (node) => ({
                ...node,
                id: "a",
            })),
        ).toBeNull();

        expect(
            updateSchemaNodeAtPath(schemaText, ["b"], (node) => ({
                ...node,
                id: "   ",
            })),
        ).toBeNull();

        const renamed = updateSchemaNodeAtPath(schemaText, ["b"], (node) => ({
            ...node,
            id: "c",
        }));
        expect(renamed).not.toBeNull();
        expect(renamed!.nextPath).toEqual(["c"]);
    });

    it("strips logic from array item nodes themselves in createDesignSchema", () => {
        const schema = {
            schemaVersion: "1.0",
            formId: "array-item-logic",
            nodes: [
                {
                    kind: "array",
                    id: "rows",
                    item: {
                        kind: "group",
                        id: "rowItem",
                        conditions: { visible: false },
                        nodes: [
                            {
                                kind: "field",
                                id: "title",
                                fieldType: "text",
                                conditions: { visible: false },
                            },
                        ],
                    },
                },
            ],
        } as unknown as Parameters<typeof createDesignSchema>[0];

        const design = createDesignSchema(schema);
        expect(design.conditionalPaths.has("rows")).toBe(true);
        expect(design.conditionalPaths.has("rows/title")).toBe(true);

        const engine = createFormEngine({ schema: design.schema });
        expect(engine.array("rows").get().rows).toHaveLength(1);
        expect(engine.field("rows.0.title").get().visible).toBe(true);
        engine.dispose();
    });

    it("seeds one placeholder item for empty arrays in createDesignSchema without altering non-empty defaults", () => {
        const createdArray = createNewNode("array", []);
        const schema = {
            schemaVersion: "1.0",
            formId: "array-placeholders",
            nodes: [
                createdArray,
                {
                    kind: "array",
                    id: "tags",
                    defaultValue: [],
                    item: { kind: "field", id: "tag", fieldType: "text" },
                },
                {
                    kind: "array",
                    id: "nested",
                    item: {
                        kind: "group",
                        id: "outerItem",
                        nodes: [
                            {
                                kind: "array",
                                id: "inner",
                                item: {
                                    kind: "field",
                                    id: "flag",
                                    fieldType: "boolean",
                                },
                            },
                        ],
                    },
                },
                {
                    kind: "array",
                    id: "presetItems",
                    defaultValue: [{ name: "Existing" }, { name: "Second" }],
                    item: {
                        kind: "group",
                        id: "presetItem",
                        nodes: [
                            { kind: "field", id: "name", fieldType: "text" },
                        ],
                    },
                },
            ],
        } as unknown as Parameters<typeof createDesignSchema>[0];

        const design = createDesignSchema(schema);
        const engine = createFormEngine({ schema: design.schema });
        expect(engine.array(createdArray.id).get().rows).toHaveLength(1);
        expect(engine.array("tags").get().rows).toHaveLength(1);
        expect(engine.field("tags[0]").get().value).toBe("");
        expect(engine.array("nested").get().rows).toHaveLength(1);
        expect(engine.array("nested[0].inner").get().rows).toHaveLength(1);
        expect(engine.field("nested[0].inner[0]").get().value).toBe(false);
        expect(engine.array("presetItems").get().rows).toHaveLength(2);
        expect(engine.field("presetItems[0].name").get().value).toBe(
            "Existing",
        );
        engine.dispose();
    });

    it("computes trailing space for every row in multi-column containers across breakpoints", () => {
        const threeFields = [{ id: "a" }, { id: "b" }, { id: "c" }];
        expect(
            computeRowTrailingSpaces(threeFields, {
                tracks: 12,
                columns: 2,
                breakpoint: "sm",
            }),
        ).toEqual([
            {
                row: 2,
                cssRow: 2,
                startCol: 7,
                remainingTracks: 6,
                defaultSpan: 6,
                gridColumns: 12,
                afterNodeId: "c",
                isLastRow: true,
                maxOrder: 0,
            },
        ]);

        // Earlier row with empty space before a full row started by newRow: true
        const earlierRowGap = [
            { id: "r1a" },
            { id: "r1b" },
            { id: "r2a", layout: { newRow: true } },
            { id: "r2b" },
            { id: "r2c" },
            { id: "r2d" },
        ];
        expect(
            computeRowTrailingSpaces(earlierRowGap, {
                tracks: 12,
                columns: 4,
                breakpoint: "lg",
            }),
        ).toEqual([
            {
                row: 1,
                cssRow: 1,
                startCol: 7,
                remainingTracks: 6,
                defaultSpan: 3,
                gridColumns: 12,
                afterNodeId: "r1b",
                isLastRow: false,
                maxOrder: 0,
            },
        ]);

        // At xs breakpoint, responsive { sm: 2 } stacks full-width so no trailing space remains
        expect(
            computeRowTrailingSpaces(threeFields, {
                tracks: 12,
                columns: { sm: 2 },
                breakpoint: "xs",
            }),
        ).toEqual([]);

        // Full last row has no trailing space
        expect(
            computeRowTrailingSpaces([{ id: "a" }, { id: "b" }], {
                tracks: 12,
                columns: 2,
                breakpoint: "sm",
            }),
        ).toEqual([]);

        // Single-track container never has trailing space
        expect(
            computeRowTrailingSpaces([{ id: "a" }], {
                tracks: 1,
                breakpoint: "lg",
            }),
        ).toEqual([]);

        // Remaining tracks smaller than defaultSpan still expose trailing space (auto-fit span on drop)
        expect(
            computeRowTrailingSpaces([{ id: "a", layout: { span: 8 } }], {
                tracks: 12,
                columns: 2,
                breakpoint: "md",
            }),
        ).toEqual([
            {
                row: 1,
                cssRow: 1,
                startCol: 9,
                remainingTracks: 4,
                defaultSpan: 6,
                gridColumns: 12,
                afterNodeId: "a",
                isLastRow: true,
                maxOrder: 0,
            },
        ]);

        // Explicit span leaving enough space for defaultSpan while honoring order
        expect(
            computeRowTrailingSpaces(
                [
                    { id: "a", layout: { span: 4, order: 2 } },
                    { id: "b", layout: { span: 4, order: 1 } },
                ],
                { tracks: 12, columns: 4, breakpoint: "md" },
            ),
        ).toEqual([
            {
                row: 1,
                cssRow: 1,
                startCol: 9,
                remainingTracks: 4,
                defaultSpan: 3,
                gridColumns: 12,
                afterNodeId: "a",
                isLastRow: true,
                maxOrder: 2,
            },
        ]);
    });

    it("applies layout.newRow and afterNodeId when dropping onto row vs next-row container dropzones", () => {
        const baseText = JSON.stringify({
            schemaVersion: "1.0",
            formId: "drop-row-flow",
            layout: { tracks: 12, columns: 4 },
            nodes: [
                { kind: "field", id: "r1a", fieldType: "text" },
                { kind: "field", id: "r1b", fieldType: "text" },
                {
                    kind: "field",
                    id: "r2a",
                    fieldType: "text",
                    layout: { newRow: true },
                },
                { kind: "field", id: "r2b", fieldType: "text" },
                { kind: "field", id: "r2c", fieldType: "text" },
                { kind: "field", id: "r2d", fieldType: "text" },
            ],
        });

        // Dropping a palette item onto Row 1's trailing space inserts right after r1b
        const row1Drop = applyDropOnContainer(
            baseText,
            [],
            { kind: "palette", addKind: "text" },
            { afterNodeId: "r1b", newRow: false },
        );
        expect(row1Drop).not.toBeNull();
        const row1Nodes = parseSchemaForBuilder(row1Drop!.schemaText)!.nodes;
        expect(row1Nodes.map((n) => n.id).slice(0, 4)).toEqual([
            "r1a",
            "r1b",
            row1Drop!.activePath[0],
            "r2a",
        ]);

        // Dropping a palette item onto Row 1's trailing space with fill-row span sets layout.span
        const row1FillDrop = applyDropOnContainer(
            baseText,
            [],
            { kind: "palette", addKind: "text" },
            { afterNodeId: "r1b", newRow: false, span: 6, breakpoint: "lg" },
        );
        expect(row1FillDrop).not.toBeNull();
        const row1FillNode = findNodeAtPath(
            parseSchemaForBuilder(row1FillDrop!.schemaText)!.nodes,
            row1FillDrop!.activePath,
        )?.node as { layout?: { span?: Record<string, number> } } | undefined;
        expect(row1FillNode?.layout?.span).toEqual({ lg: 6 });

        // Dragging r2a (first item on Row 2 with newRow: true) onto Row 1's trailing space clears newRow
        const pullUp = applyDropOnContainer(
            baseText,
            [],
            { kind: "node", parentPath: [], nodeId: "r2a" },
            { afterNodeId: "r1b", newRow: false },
        );
        expect(pullUp).not.toBeNull();
        const pulledNode = findNodeAtPath(
            parseSchemaForBuilder(pullUp!.schemaText)!.nodes,
            ["r2a"],
        )?.node as { layout?: { newRow?: boolean } } | undefined;
        expect(pulledNode?.layout?.newRow).toBeUndefined();

        // Dropping palette item onto next-row dropzone automatically sets layout.newRow = true
        const nextRowDrop = applyDropOnContainer(
            baseText,
            [],
            { kind: "palette", addKind: "text" },
            { newRow: true },
        );
        expect(nextRowDrop).not.toBeNull();
        const nextRowNode = findNodeAtPath(
            parseSchemaForBuilder(nextRowDrop!.schemaText)!.nodes,
            nextRowDrop!.activePath,
        )?.node as { layout?: { newRow?: boolean } } | undefined;
        expect(nextRowNode?.layout?.newRow).toBe(true);

        // Dropping palette item onto next-row dropzone with fill-row span sets both newRow and span
        const nextRowFillDrop = applyDropOnContainer(
            baseText,
            [],
            { kind: "palette", addKind: "text" },
            { newRow: true, span: 12, breakpoint: "lg" },
        );
        expect(nextRowFillDrop).not.toBeNull();
        const nextRowFillNode = findNodeAtPath(
            parseSchemaForBuilder(nextRowFillDrop!.schemaText)!.nodes,
            nextRowFillDrop!.activePath,
        )?.node as
            | {
                  layout?: {
                      newRow?: boolean;
                      span?: Record<string, number>;
                  };
              }
            | undefined;
        expect(nextRowFillNode?.layout).toEqual({
            newRow: true,
            span: { lg: 12 },
        });

        // Dragging the last node onto the next-row dropzone sets layout.newRow = true even without index change
        const lastToNextRow = applyDropOnContainer(
            baseText,
            [],
            { kind: "node", parentPath: [], nodeId: "r2d" },
            { newRow: true },
        );
        expect(lastToNextRow).not.toBeNull();
        const updatedLast = findNodeAtPath(
            parseSchemaForBuilder(lastToNextRow!.schemaText)!.nodes,
            ["r2d"],
        )?.node as { layout?: { newRow?: boolean } } | undefined;
        expect(updatedLast?.layout?.newRow).toBe(true);
    });

    it("swaps node positions and item layout when dropping a node on top of another node", () => {
        const baseText = JSON.stringify({
            schemaVersion: "1.0",
            formId: "swap-test",
            nodes: [
                {
                    kind: "field",
                    id: "first",
                    fieldType: "text",
                    layout: { span: 4 },
                },
                {
                    kind: "field",
                    id: "second",
                    fieldType: "text",
                    layout: { span: 8, newRow: true },
                },
                {
                    kind: "group",
                    id: "grp",
                    dataScope: true,
                    layout: { span: 6, columns: 2, tracks: 12 },
                    nodes: [
                        {
                            kind: "field",
                            id: "inner",
                            fieldType: "text",
                            layout: { span: 12 },
                        },
                    ],
                },
            ],
        });

        // Same-container swap exchanges positions and item layouts
        const swapped = applyDropOnNode(baseText, [], "second", "swap", {
            kind: "node",
            parentPath: [],
            nodeId: "first",
        });
        expect(swapped).not.toBeNull();
        expect(swapped!.activePath).toEqual(["first"]);
        const nodes = parseSchemaForBuilder(swapped!.schemaText)!.nodes;
        expect(nodes.map((n) => n.id)).toEqual(["second", "first", "grp"]);
        expect((nodes[0] as unknown as { layout?: unknown }).layout).toEqual({
            span: 4,
        });
        expect((nodes[1] as unknown as { layout?: unknown }).layout).toEqual({
            span: 8,
            newRow: true,
        });

        // Swapping with a group swaps item placement layout while preserving the group's columns/tracks
        const swappedWithGroup = applyDropOnNode(
            swapped!.schemaText,
            [],
            "grp",
            "swap",
            { kind: "node", parentPath: [], nodeId: "second" },
        );
        expect(swappedWithGroup).not.toBeNull();
        const afterGroupSwap = parseSchemaForBuilder(
            swappedWithGroup!.schemaText,
        )!.nodes;
        expect(afterGroupSwap.map((n) => n.id)).toEqual([
            "grp",
            "first",
            "second",
        ]);
        expect(
            (afterGroupSwap[0] as unknown as { layout?: unknown }).layout,
        ).toEqual({ columns: 2, tracks: 12, span: 4 });
        expect(
            (afterGroupSwap[2] as unknown as { layout?: unknown }).layout,
        ).toEqual({ span: 6 });

        // Cross-container swap exchanges positions and item layouts between root and group
        const crossSwapped = applyDropOnNode(
            baseText,
            ["grp"],
            "inner",
            "swap",
            { kind: "node", parentPath: [], nodeId: "first" },
        );
        expect(crossSwapped).not.toBeNull();
        expect(crossSwapped!.activePath).toEqual(["grp", "first"]);
        const crossNodes = parseSchemaForBuilder(
            crossSwapped!.schemaText,
        )!.nodes;
        expect(crossNodes[0]!.id).toBe("inner");
        expect(
            (crossNodes[0] as unknown as { layout?: unknown }).layout,
        ).toEqual({ span: 4 });
        const grpNode = crossNodes[2] as unknown as {
            nodes: Array<{ id: string; layout?: unknown }>;
        };
        expect(grpNode.nodes[0]!.id).toBe("first");
        expect(grpNode.nodes[0]!.layout).toEqual({ span: 12 });
    });

    it("maps schema diagnostics to node paths and aggregates per-node severity", () => {
        const orderNodes = getPresetById("order-form").schema.nodes;
        const notices = buildSchemaNotices(
            {
                ok: false,
                diagnostics: [
                    {
                        code: "E_UNKNOWN_REGISTRY_ID",
                        phase: "compile",
                        message: "Unknown provider",
                        location: { pointer: "/nodes/4/nodes/0/options" },
                    },
                    {
                        code: "W_X_DEPRECATED",
                        phase: "validate-input",
                        message: "Deprecated hint",
                        location: {
                            pointer: "",
                            schemaPath: "/items[*]/qty",
                        },
                    },
                    {
                        code: "W_X_DEPRECATED",
                        phase: "validate-input",
                        message: "Another warning on same node",
                        location: { pointer: "/nodes/4/nodes/0/label" },
                    },
                ],
            },
            orderNodes,
        );

        expect(notices).toHaveLength(3);
        expect(notices[0]!.nodePathKey).toBe("shipping/street");
        expect(notices[0]!.severity).toBe("error");
        expect(notices[1]!.nodePathKey).toBe("items/qty");
        expect(notices[1]!.severity).toBe("warning");
        expect(notices[2]!.nodePathKey).toBe("shipping/street");

        const byNode = summarizeNoticesByNode(notices);
        expect(byNode.get("shipping/street")).toEqual({
            count: 2,
            highestSeverity: "error",
        });
        expect(byNode.get("items/qty")).toEqual({
            count: 1,
            highestSeverity: "warning",
        });
        expect(getHighestSeverity(notices)).toBe("error");
        expect(getHighestSeverity([notices[1]!])).toBe("warning");
        expect(getHighestSeverity([])).toBeNull();
    });

    it("round-trips item group layout tracks and columns in nodeToArrayDraft / arrayDraftToNode", () => {
        const orderNodes = getPresetById("order-form").schema.nodes;
        const itemsNode = orderNodes.find((n) => n.id === "items")!;
        const draft = nodeToArrayDraft(itemsNode)!;
        expect(draft.itemIsGroup).toBe(true);

        const updated = arrayDraftToNode(
            { ...draft, itemTracks: 6, itemColumns: { xs: 1, md: 3 } },
            itemsNode,
        );
        const updatedDraft = nodeToArrayDraft(updated)!;
        expect(updatedDraft.itemTracks).toBe(6);
        expect(updatedDraft.itemColumns).toEqual({ xs: 1, md: 3 });
    });

    it("preserves data keys when swapping fields across a transparent group in the same data scope", () => {
        const schemaText = JSON.stringify({
            schemaVersion: "1.0",
            formId: "transparent-swap",
            nodes: [
                { kind: "field", id: "a", fieldType: "text" },
                {
                    kind: "group",
                    id: "g",
                    nodes: [{ kind: "field", id: "b", fieldType: "text" }],
                },
            ],
        });

        const swapped = swapSchemaNodes(schemaText, [], "a", ["g"], "b");
        expect(swapped).not.toBeNull();
        expect(swapped!.activePath).toEqual(["g", "a"]);

        const parsed = parseSchemaForBuilder(swapped!.schemaText)!;
        expect(parsed.nodes[0]?.id).toBe("b");
        const group = parsed.nodes[1] as {
            kind: "group";
            nodes: Array<{ id: string }>;
        };
        expect(group.nodes[0]?.id).toBe("a");
    });

    it("assigns destination-relative layout.order when dropping onto ordered rows or container ends", () => {
        const schemaText = JSON.stringify({
            schemaVersion: "1.0",
            formId: "ordered-drop",
            layout: { tracks: 12, columns: 4 },
            nodes: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    layout: { order: 1 },
                },
                {
                    kind: "field",
                    id: "b",
                    fieldType: "text",
                    layout: { order: 2 },
                },
                {
                    kind: "field",
                    id: "c",
                    fieldType: "text",
                    layout: { order: 3, newRow: true },
                },
            ],
        });

        const row1Drop = applyDropOnContainer(
            schemaText,
            [],
            { kind: "palette", addKind: "text" },
            { afterNodeId: "b", newRow: false },
        );
        expect(row1Drop).not.toBeNull();
        const row1Nodes = parseSchemaForBuilder(row1Drop!.schemaText)!.nodes;
        const solvedRow1 = solveGridLayout(row1Nodes, {
            tracks: 12,
            columns: 4,
            breakpoint: "lg",
        });
        expect(solvedRow1.items.map((i) => i.id)).toEqual([
            "a",
            "b",
            row1Drop!.activePath[0],
            "c",
        ]);
        expect(solvedRow1.items[2]?.row).toBe(1);

        // End-of-container drop lands after `c` instead of jumping before `a`
        const endDrop = applyDropOnContainer(
            schemaText,
            [],
            { kind: "palette", addKind: "text" },
            { newRow: true },
        );
        expect(endDrop).not.toBeNull();
        const endNodes = parseSchemaForBuilder(endDrop!.schemaText)!.nodes;
        const solvedEnd = solveGridLayout(endNodes, {
            tracks: 12,
            columns: 4,
            breakpoint: "lg",
        });
        expect(solvedEnd.items.map((i) => i.id)).toEqual([
            "a",
            "b",
            "c",
            endDrop!.activePath[0],
        ]);
    });

    it("fits existing wide nodes into trailing row space and respects xs breakpoint spans", () => {
        const schemaText = JSON.stringify({
            schemaVersion: "1.0",
            formId: "fit-wide-node",
            layout: { tracks: 12, columns: 2 },
            nodes: [
                {
                    kind: "field",
                    id: "a",
                    fieldType: "text",
                    layout: { span: 6 },
                },
                {
                    kind: "field",
                    id: "b",
                    fieldType: "text",
                    layout: { span: 12 },
                },
            ],
        });

        const geo = computeContainerDropGeometry(
            parseSchemaForBuilder(schemaText)!.nodes,
            { tracks: 12, columns: 2, breakpoint: "sm" },
        );
        expect(geo.itemSpans.get("a")).toBe(6);
        expect(geo.itemSpans.get("b")).toBe(12);

        const fitted = applyDropOnContainer(
            schemaText,
            [],
            { kind: "node", parentPath: [], nodeId: "b" },
            { afterNodeId: "a", newRow: false, maxSpan: 6, breakpoint: "xs" },
        );
        expect(fitted).not.toBeNull();
        const fittedNodes = parseSchemaForBuilder(fitted!.schemaText)!.nodes;
        const solved = solveGridLayout(fittedNodes, {
            tracks: 12,
            columns: 2,
            breakpoint: "xs",
        });
        expect(solved.items.find((i) => i.id === "a")?.row).toBe(1);
        expect(solved.items.find((i) => i.id === "b")?.row).toBe(1);
        expect(solved.items.find((i) => i.id === "b")?.colSpan).toBe(6);
    });
});
