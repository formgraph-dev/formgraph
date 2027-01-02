import {
    createRegistry,
    type OptionsProvider,
    type SelectedResolver,
    type SubmitTarget,
    type SubmitTargetInput,
    type SubmitTargetResult,
    type ValidationSource,
} from "@formgraph/engine";
import type { AssetStore } from "@formgraph/engine/plugins/assets";
import { debug } from "@formgraph/engine/plugins/debug";
import { icu } from "@formgraph/engine/plugins/icu";
import { createJsonLogicEvaluator } from "@formgraph/expr-jsonlogic";
import { draftRows } from "@formgraph/plugins/draft-rows";
import { wizard } from "@formgraph/plugins/wizard";
import type { Json, SelectOption } from "@formgraph/schema";

export interface MockOptionItem {
    readonly value: string;
    readonly label: string;
    readonly parent?: string;
}

export interface MockProviderConfig {
    readonly id: string;
    readonly label: string;
    readonly delayMs: number;
    readonly parentParam?: string;
    readonly options: readonly MockOptionItem[];
}

export interface MockValidationSourceConfig {
    readonly id: string;
    readonly label: string;
    readonly delayMs: number;
    readonly takenValues: readonly string[];
    readonly errorMessage: string;
}

export type MockSubmitBehavior = "accept" | "reject-field" | "network-error";

export interface MockSubmitConfig {
    readonly behavior: MockSubmitBehavior;
    readonly delayMs: number;
    readonly rejectPath: string;
    readonly rejectMessage: string;
}

export interface SubmissionRecord {
    readonly id: string;
    readonly timestamp: string;
    readonly targetId: string;
    readonly mode: "full" | "patch";
    readonly status: "accepted" | "rejected" | "error";
    readonly durationMs: number;
    readonly payload: Json;
    readonly response: Json;
}

export const DEFAULT_PROVIDERS: readonly MockProviderConfig[] = [
    {
        id: "countries",
        label: "Countries",
        delayMs: 120,
        options: [
            { value: "us", label: "United States" },
            { value: "uk", label: "United Kingdom" },
            { value: "jp", label: "Japan" },
            { value: "de", label: "Germany" },
        ],
    },
    {
        id: "cities",
        label: "Cities (by /country)",
        delayMs: 180,
        parentParam: "/country",
        options: [
            { value: "sf", label: "San Francisco", parent: "us" },
            { value: "nyc", label: "New York", parent: "us" },
            { value: "sea", label: "Seattle", parent: "us" },
            { value: "lon", label: "London", parent: "uk" },
            { value: "edi", label: "Edinburgh", parent: "uk" },
            { value: "tyo", label: "Tokyo", parent: "jp" },
            { value: "osa", label: "Osaka", parent: "jp" },
            { value: "ber", label: "Berlin", parent: "de" },
            { value: "muc", label: "Munich", parent: "de" },
        ],
    },
];

export const DEFAULT_VALIDATION_SOURCES: readonly MockValidationSourceConfig[] =
    [
        {
            id: "check-username",
            label: "Username availability",
            delayMs: 220,
            takenValues: ["admin", "root", "system", "formgraph"],
            errorMessage: "That username is already taken.",
        },
    ];

export const DEFAULT_SUBMIT_CONFIG: MockSubmitConfig = {
    behavior: "accept",
    delayMs: 200,
    rejectPath: "/customerEmail",
    rejectMessage: "Server rejected this value (simulated 422 response).",
};

async function waitDelay(
    ms: number,
    signal?: { readonly aborted: boolean },
): Promise<void> {
    if (ms <= 0) return;
    await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
            if (signal?.aborted) {
                reject(new Error("Aborted"));
                return;
            }
            resolve();
        }, ms);
        if (signal?.aborted) {
            clearTimeout(timer);
            reject(new Error("Aborted"));
        }
    });
}

function readParentValue(
    input: Json,
    parentParam: string | undefined,
): string | undefined {
    if (
        !parentParam ||
        !input ||
        typeof input !== "object" ||
        Array.isArray(input)
    ) {
        return undefined;
    }
    const obj = input as Record<string, Json>;
    const deps = obj["deps"];
    if (deps && typeof deps === "object" && !Array.isArray(deps)) {
        const depRecord = deps as Record<string, Json>;
        const direct = depRecord[parentParam];
        if (typeof direct === "string") return direct;
        const stripped = parentParam.replace(/^\//, "");
        if (typeof depRecord[stripped] === "string") {
            return depRecord[stripped] as string;
        }
    }
    const direct = obj[parentParam];
    if (typeof direct === "string") return direct;
    const stripped = parentParam.replace(/^\//, "");
    if (typeof obj[stripped] === "string") return obj[stripped] as string;
    return undefined;
}

function createMockProvider(config: MockProviderConfig): OptionsProvider {
    return async (input, ctx) => {
        await waitDelay(config.delayMs, ctx.signal);
        const parentVal = readParentValue(input, config.parentParam);
        const query =
            input &&
            typeof input === "object" &&
            !Array.isArray(input) &&
            typeof (input as Record<string, Json>)["query"] === "string"
                ? ((input as Record<string, Json>)["query"] as string)
                      .trim()
                      .toLowerCase()
                : "";

        const items: SelectOption[] = config.options
            .filter((opt) => {
                if (config.parentParam && parentVal !== undefined) {
                    if (opt.parent && opt.parent !== parentVal) {
                        return false;
                    }
                }
                if (query.length > 0) {
                    return (
                        opt.label.toLowerCase().includes(query) ||
                        opt.value.toLowerCase().includes(query)
                    );
                }
                return true;
            })
            .map((opt) => ({ value: opt.value, label: opt.label }));

        return { options: items, nextState: null };
    };
}

function createMockSelectedResolver(
    config: MockProviderConfig,
): SelectedResolver {
    return async (input, ctx) => {
        await waitDelay(Math.min(config.delayMs, 80), ctx.signal);
        const values = input.values;
        const out: SelectOption[] = [];
        for (const val of values) {
            const match = config.options.find((opt) => opt.value === val);
            if (match) {
                out.push({ value: match.value, label: match.label });
            }
        }
        return out;
    };
}

function createMockValidationSource(
    config: MockValidationSourceConfig,
): ValidationSource {
    return async (input, ctx) => {
        await waitDelay(config.delayMs, ctx.signal);
        if (typeof input.value !== "string" || input.value.trim() === "") {
            return true;
        }
        const normalized = input.value.trim().toLowerCase();
        const isTaken = config.takenValues.some(
            (v) => v.trim().toLowerCase() === normalized,
        );
        if (isTaken) {
            return {
                code: "E_PLAYGROUND_TAKEN",
                severity: "error",
                message: config.errorMessage,
            };
        }
        return true;
    };
}

function createMockSubmitTarget(
    targetId: string,
    getSubmitConfig: () => MockSubmitConfig,
    onSubmission: (record: SubmissionRecord) => void,
): SubmitTarget {
    return async (
        input: SubmitTargetInput,
        ctx,
    ): Promise<SubmitTargetResult> => {
        const config = getSubmitConfig();
        const started = Date.now();
        await waitDelay(config.delayMs, ctx.signal);
        const durationMs = Date.now() - started;
        const timestamp = new Date().toISOString();
        const id = `sub-${timestamp}-${Math.random().toString(36).slice(2, 7)}`;

        if (config.behavior === "network-error") {
            const response: Json = {
                ok: false,
                error: "Simulated 503 Service Unavailable",
            };
            onSubmission({
                id,
                timestamp,
                targetId,
                mode: input.mode,
                status: "error",
                durationMs,
                payload: input.payload,
                response,
            });
            throw new Error("Simulated 503 Service Unavailable");
        }

        if (config.behavior === "reject-field") {
            const rejectPath = config.rejectPath.trim() || "/";
            const result: SubmitTargetResult = {
                ok: false,
                errors: [
                    {
                        path: rejectPath,
                        code: "E_SERVER_REJECTED",
                        severity: "error",
                        message: config.rejectMessage,
                    },
                ],
            };
            onSubmission({
                id,
                timestamp,
                targetId,
                mode: input.mode,
                status: "rejected",
                durationMs,
                payload: input.payload,
                response: {
                    ok: false,
                    errors: [
                        {
                            path: rejectPath,
                            code: "E_SERVER_REJECTED",
                            message: config.rejectMessage,
                        },
                    ],
                },
            });
            return result;
        }

        const response: Json = {
            ok: true,
            receivedAt: timestamp,
            mode: input.mode,
            fieldCount: input.serializedPaths.length,
        };
        onSubmission({
            id,
            timestamp,
            targetId,
            mode: input.mode,
            status: "accepted",
            durationMs,
            payload: input.payload,
            response,
        });
        return { ok: true, entity: input.payload };
    };
}

export interface BuildPlaygroundRegistryOptions {
    readonly providers: readonly MockProviderConfig[];
    readonly validationSources: readonly MockValidationSourceConfig[];
    readonly getSubmitConfig: () => MockSubmitConfig;
    readonly onSubmission: (record: SubmissionRecord) => void;
    readonly submitTargetIds?: readonly string[];
}

export function buildPlaygroundRegistry(
    options: BuildPlaygroundRegistryOptions,
) {
    const providers: Record<string, OptionsProvider> = {};
    const selectedResolvers: Record<string, SelectedResolver> = {};
    for (const provider of options.providers) {
        if (!provider.id.trim()) continue;
        providers[provider.id] = createMockProvider(provider);
        selectedResolvers[`${provider.id}-selected`] =
            createMockSelectedResolver(provider);
    }

    const validationSources: Record<string, ValidationSource> = {};
    for (const source of options.validationSources) {
        if (!source.id.trim()) continue;
        validationSources[source.id] = createMockValidationSource(source);
    }

    const targetIds = new Set<string>([
        "playground-submit",
        ...(options.submitTargetIds ?? []),
    ]);
    const submitTargets: Record<string, SubmitTarget> = {};
    for (const targetId of targetIds) {
        if (!targetId.trim()) continue;
        submitTargets[targetId] = createMockSubmitTarget(
            targetId,
            options.getSubmitConfig,
            options.onSubmission,
        );
    }

    return createRegistry({
        evaluators: {
            "json-logic": createJsonLogicEvaluator(),
        },
        plugins: [debug, icu, wizard, draftRows],
        optionsProviders: providers,
        selectedResolvers,
        validationSources,
        submitTargets,
        assetStores: {
            default: createPlaygroundAssetStore(),
        },
    });
}

export function createPlaygroundAssetStore(): AssetStore {
    return {
        async upload(file, opts) {
            opts.onProgress(1);
            return {
                ref: `playground://${encodeURIComponent(file.name)}`,
                name: file.name,
                size: file.size,
                type: file.type,
            };
        },
        remove() {
            // No-op in playground in-memory store.
        },
    };
}

export type PlaygroundRegistry = ReturnType<typeof buildPlaygroundRegistry>;
