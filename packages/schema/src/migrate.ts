import { createDiagnostic, type Diagnostic, type Json } from "./diagnostics.js";
import type { Migration } from "./types.js";

export const CURRENT_SCHEMA_VERSION = "1.0" as const;

export interface ParsedSchemaVersion {
    readonly major: number;
    readonly minor: number;
    readonly raw: string;
}

const SCHEMA_VERSION_PATTERN = /^(\d+)\.(\d+)$/;

export function parseSchemaVersion(value: unknown): ParsedSchemaVersion | null {
    if (typeof value !== "string") {
        return null;
    }
    const match = SCHEMA_VERSION_PATTERN.exec(value);
    if (!match) {
        return null;
    }
    const major = Number(match[1]);
    const minor = Number(match[2]);
    if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor)) {
        return null;
    }
    return { major, minor, raw: value };
}

export function defineMigration(migration: Migration): Migration {
    if (
        !Number.isSafeInteger(migration.from) ||
        migration.from < 0 ||
        migration.to !== migration.from + 1
    ) {
        throw new Error(
            `Invalid migration step ${String(migration.from)} -> ${String(migration.to)}: 'to' must equal 'from + 1'.`,
        );
    }
    return migration;
}

export class MigrationRegistry {
    private readonly steps = new Map<number, Migration>();

    register(migration: Migration): this {
        if (
            !Number.isSafeInteger(migration.from) ||
            migration.from < 0 ||
            migration.to !== migration.from + 1
        ) {
            throw new Error(
                `Invalid migration step ${String(migration.from)} -> ${String(migration.to)}: 'to' must equal 'from + 1'.`,
            );
        }
        this.steps.set(migration.from, migration);
        return this;
    }

    get(from: number): Migration | undefined {
        return this.steps.get(from);
    }

    list(): Migration[] {
        return [...this.steps.values()];
    }
}

export interface RunMigrationsResult {
    readonly ok: boolean;
    readonly json: unknown;
    readonly diagnostics: Diagnostic[];
}

export function runMigrations(
    input: unknown,
    fromMajor: number,
    toMajor: number,
    migrations: ReadonlyArray<Migration>,
    options: Record<string, Json> = {},
): RunMigrationsResult {
    if (fromMajor === toMajor) {
        return { ok: true, json: input, diagnostics: [] };
    }

    const byFrom = new Map<number, Migration>();
    for (const step of migrations) {
        if (step.to === step.from + 1) {
            byFrom.set(step.from, step);
        }
    }

    const diagnostics: Diagnostic[] = [];
    let current = input;

    for (let major = fromMajor; major < toMajor; major++) {
        const step = byFrom.get(major);
        if (!step) {
            diagnostics.push(
                createDiagnostic(
                    "E_MIGRATION_MISSING",
                    "migrate",
                    `No migration registered from schema major version ${String(major)} to ${String(major + 1)}.`,
                    {
                        location: { pointer: "/schemaVersion" },
                        detail: { from: major, to: major + 1 },
                    },
                ),
            );
            return { ok: false, json: current, diagnostics };
        }

        const stepDiagnostics: Diagnostic[] = [];
        try {
            current = step.migrate(current, {
                options,
                report(d) {
                    stepDiagnostics.push(d);
                },
            });
        } catch (err) {
            stepDiagnostics.push(
                createDiagnostic(
                    "E_MIGRATION",
                    "migrate",
                    err instanceof Error
                        ? `Migration ${String(major)} -> ${String(major + 1)} threw: ${err.message}`
                        : `Migration ${String(major)} -> ${String(major + 1)} threw an error.`,
                    {
                        location: { pointer: "/schemaVersion" },
                        detail: { from: major, to: major + 1 },
                    },
                ),
            );
        }
        diagnostics.push(...stepDiagnostics);

        if (stepDiagnostics.some((d) => d.code.startsWith("E_"))) {
            return { ok: false, json: current, diagnostics };
        }

        const outVersion =
            current !== null &&
            typeof current === "object" &&
            !Array.isArray(current)
                ? parseSchemaVersion(
                      (current as Record<string, unknown>)["schemaVersion"],
                  )
                : null;
        if (!outVersion || outVersion.major !== step.to) {
            diagnostics.push(
                createDiagnostic(
                    "E_MIGRATION",
                    "migrate",
                    `Migration ${String(major)} -> ${String(step.to)} must produce a schema with schemaVersion major ${String(step.to)}.`,
                    {
                        location: { pointer: "/schemaVersion" },
                        detail: {
                            from: major,
                            to: step.to,
                            actual: outVersion?.raw ?? null,
                        },
                    },
                ),
            );
            return { ok: false, json: current, diagnostics };
        }
    }

    return { ok: true, json: current, diagnostics };
}
