import type { FormSchema } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    buildSchemaNotices,
    getHighestSeverity,
    summarizeNoticesByNode,
    validateBuilderSchema,
    validateBuilderSchemaText,
} from "./index";

describe("validation and notices", () => {
    it("validates valid FormSchema objects", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "valid-form",
            title: "Valid Form",
            nodes: [
                {
                    kind: "field",
                    id: "email",
                    fieldType: "text",
                    label: "Email",
                },
            ],
        };

        const res = validateBuilderSchema(schema);
        expect(res.ok).toBe(true);
        expect(res.diagnostics).toEqual([]);
        expect(res.compiled).toBeDefined();
    });

    it("detects ICU unbalanced brace errors when validateIcu is enabled and maps them to node notices", () => {
        const schema: FormSchema = {
            schemaVersion: "0.1",
            formId: "icu-form",
            nodes: [
                {
                    kind: "field",
                    id: "greeting",
                    fieldType: "text",
                    label: "Hello {name",
                },
            ],
        };

        const res = validateBuilderSchema(schema, { validateIcu: true });
        expect(res.ok).toBe(false);
        expect(res.diagnostics.length).toBeGreaterThan(0);

        const notices = buildSchemaNotices(res, schema.nodes);
        expect(notices.length).toBeGreaterThan(0);
        expect(notices[0]!.nodePath).toEqual(["greeting"]);
        expect(notices[0]!.nodePathKey).toBe("greeting");

        const summary = summarizeNoticesByNode(notices);
        expect(summary.get("greeting")).toEqual({
            count: 1,
            highestSeverity: "error",
        });
        expect(getHighestSeverity(notices)).toBe("error");
    });

    it("reports JSON syntax errors via validateBuilderSchemaText", () => {
        const res = validateBuilderSchemaText("{ invalid json");
        expect(res.ok).toBe(false);
        expect(res.parseError).toBeDefined();
        const notices = buildSchemaNotices(res, []);
        expect(notices[0]!.code).toBe("JSON");
    });
});
