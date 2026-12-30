import { createRegistry } from "@formgraph/engine";
import type { CompileRegistry, FormSchema } from "@formgraph/schema";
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

    it("preserves custom regexEngine when validating with an engine Registry", () => {
        const schema: FormSchema = {
            schemaVersion: "1.0",
            formId: "regex-form",
            nodes: [
                {
                    kind: "field",
                    id: "code",
                    fieldType: "text",
                    validations: [{ type: "pattern", value: "^blocked$" }],
                },
            ],
        };

        let calls = 0;
        const customEngine = {
            compile(pattern: string) {
                calls += 1;
                if (pattern === "^blocked$") {
                    throw new Error("Blocked regex pattern");
                }
                const re = new RegExp(pattern);
                return { test: (value: string) => re.test(value) };
            },
        };

        const engineRegistry = createRegistry().regex(customEngine);
        const compileRegistry: CompileRegistry = {
            regex: customEngine,
        };

        const viaEngine = validateBuilderSchema(schema, {
            registry: engineRegistry,
        });
        const viaCompile = validateBuilderSchema(schema, {
            registry: compileRegistry,
        });

        expect(calls).toBe(2);
        expect(viaEngine.ok).toBe(false);
        expect(viaCompile.ok).toBe(false);
        expect(viaEngine.diagnostics.map((d) => d.code)).toEqual(
            viaCompile.diagnostics.map((d) => d.code),
        );
        expect(
            viaEngine.diagnostics.some((d) => d.code === "E_INVALID_PATTERN"),
        ).toBe(true);
    });
});
