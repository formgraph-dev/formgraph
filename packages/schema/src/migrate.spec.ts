import { describe, expect, test } from "vitest";

import { createDiagnostic } from "./diagnostics";
import {
    defineMigration,
    MigrationRegistry,
    parseSchemaVersion,
    runMigrations,
} from "./migrate";

describe("migrations", () => {
    test("parses MAJOR.MINOR schemaVersion strings", () => {
        expect(parseSchemaVersion("0.1")).toEqual({
            major: 0,
            minor: 1,
            raw: "0.1",
        });
        expect(parseSchemaVersion("1.2")).toEqual({
            major: 1,
            minor: 2,
            raw: "1.2",
        });
        expect(parseSchemaVersion("1.0.0")).toBeNull();
        expect(parseSchemaVersion(1)).toBeNull();
    });

    test("defineMigration validates sequential major step", () => {
        const m = defineMigration({
            from: 1,
            to: 2,
            migrate: (json) => json,
        });
        expect(m.from).toBe(1);
        expect(m.to).toBe(2);

        expect(() =>
            defineMigration({
                from: 1,
                to: 3,
                migrate: (json) => json,
            }),
        ).toThrow("'to' must equal 'from + 1'");
    });

    test("chains migrations one major at a time and collects diagnostics", () => {
        const reg = new MigrationRegistry()
            .register({
                from: 1,
                to: 2,
                migrate(json) {
                    return {
                        ...(json as Record<string, unknown>),
                        schemaVersion: "2.0",
                        migrated1to2: true,
                    };
                },
            })
            .register({
                from: 2,
                to: 3,
                migrate(json) {
                    return {
                        ...(json as Record<string, unknown>),
                        schemaVersion: "3.0",
                        migrated2to3: true,
                    };
                },
            });

        const res = runMigrations(
            { schemaVersion: "1.0", formId: "test", nodes: [] },
            1,
            3,
            reg.list(),
        );
        expect(res.ok).toBe(true);
        expect(res.diagnostics).toEqual([]);
        expect(res.json).toEqual({
            schemaVersion: "3.0",
            formId: "test",
            nodes: [],
            migrated1to2: true,
            migrated2to3: true,
        });
    });

    test("reports E_MIGRATION_MISSING when a step is absent", () => {
        const res = runMigrations(
            { schemaVersion: "1.0", formId: "test", nodes: [] },
            1,
            2,
            [],
        );
        expect(res.ok).toBe(false);
        expect(res.diagnostics[0]?.code).toBe("E_MIGRATION_MISSING");
    });

    test("collects all E_MIGRATION errors reported by a step and stops", () => {
        const res = runMigrations({ schemaVersion: "1.0" }, 1, 2, [
            {
                from: 1,
                to: 2,
                migrate(json, ctx) {
                    ctx.report(
                        createDiagnostic(
                            "E_MIGRATION",
                            "migrate",
                            "First problem",
                            { location: { pointer: "/a" } },
                        ),
                    );
                    ctx.report(
                        createDiagnostic(
                            "E_MIGRATION",
                            "migrate",
                            "Second problem",
                            { location: { pointer: "/b" } },
                        ),
                    );
                    return json;
                },
            },
        ]);
        expect(res.ok).toBe(false);
        expect(res.diagnostics.map((d) => d.code)).toEqual([
            "E_MIGRATION",
            "E_MIGRATION",
        ]);
    });

    test("reports E_MIGRATION when step output does not advance schemaVersion major to step.to", () => {
        const res = runMigrations({ schemaVersion: "1.0" }, 1, 2, [
            {
                from: 1,
                to: 2,
                migrate(json) {
                    return json;
                },
            },
        ]);
        expect(res.ok).toBe(false);
        expect(res.diagnostics[0]?.code).toBe("E_MIGRATION");
        expect(res.diagnostics[0]?.location?.pointer).toBe("/schemaVersion");
    });
});
