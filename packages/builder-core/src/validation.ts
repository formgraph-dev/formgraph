import type { Registry } from "@formgraph/engine";
import { validateIcuMessage } from "@formgraph/engine/plugins/icu";
import {
    compileSchema,
    detectSchema,
    type CompileRegistry,
    type FormSchema,
    type PluginOptionSpec,
    validateSchemaInput,
} from "@formgraph/schema";

import type { SchemaValidationResult } from "./types";

function isEngineRegistry(
    registry: Registry<any> | CompileRegistry,
): registry is Registry<any> {
    return (
        "plugins" in registry &&
        typeof (registry as Registry<any>).plugins?.entries === "function"
    );
}

export function toCompileRegistry(
    registry: Registry<any> | CompileRegistry,
): CompileRegistry {
    if (!isEngineRegistry(registry)) {
        return registry;
    }
    const pluginOptions = new Map<string, PluginOptionSpec>();
    for (const [name, factory] of registry.plugins.entries()) {
        if (
            factory.version !== undefined ||
            factory.formOptions !== undefined ||
            factory.nodeOptions !== undefined
        ) {
            const major = factory.version ?? 1;
            pluginOptions.set(`${name}@${String(major)}`, {
                ...(factory.formOptions !== undefined
                    ? { form: factory.formOptions }
                    : {}),
                ...(factory.nodeOptions !== undefined
                    ? { node: factory.nodeOptions }
                    : {}),
                ...(factory.nodeKinds !== undefined
                    ? { nodeKinds: factory.nodeKinds }
                    : {}),
            });
        }
    }
    return {
        evaluators: new Map(registry.evaluators.entries()),
        fieldTypes: new Set(registry.fieldTypes.keys()),
        validators: new Set(registry.validators.keys()),
        functions: new Set(registry.functions.keys()),
        validationSources: new Set(registry.validationSources.keys()),
        optionsProviders: new Set(registry.optionsProviders.keys()),
        queryTransformers: new Set(registry.queryTransformers.keys()),
        resultTransformers: new Set(registry.resultTransformers.keys()),
        selectedResolvers: new Set(registry.selectedResolvers.keys()),
        schemaSources: new Set(registry.schemaSources.keys()),
        entitySources: new Set(registry.entitySources.keys()),
        inboundTransformers: new Set(registry.inboundTransformers.keys()),
        outboundTransformers: new Set(registry.outboundTransformers.keys()),
        submitTargets: new Set(registry.submitTargets.keys()),
        assetStores: new Set(registry.assetStores.keys()),
        localeSources: new Set(registry.localeSources.keys()),
        effectHandlers: new Set(registry.effectHandlers.keys()),
        ...(registry.regexEngine !== undefined
            ? { regex: registry.regexEngine }
            : {}),
        ...(pluginOptions.size > 0 ? { pluginOptions } : {}),
    };
}

export function extractSubmitTargetId(raw: unknown): string | undefined {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return undefined;
    }
    const submission = (raw as Record<string, unknown>)["submission"];
    if (
        !submission ||
        typeof submission !== "object" ||
        Array.isArray(submission)
    ) {
        return undefined;
    }
    const targetId = (submission as Record<string, unknown>)["targetId"];
    return typeof targetId === "string" && targetId.trim().length > 0
        ? targetId.trim()
        : undefined;
}

export interface ValidateBuilderSchemaOptions {
    readonly registry?: Registry<any> | CompileRegistry;
    readonly validateIcu?: boolean;
}

export function validateBuilderSchema(
    input: unknown,
    options?: ValidateBuilderSchemaOptions,
): SchemaValidationResult {
    const detected = detectSchema(input);
    if (!detected.ok) {
        return {
            ok: false,
            diagnostics: detected.diagnostics,
        };
    }

    const useIcu =
        options?.validateIcu ??
        (options?.registry !== undefined &&
            isEngineRegistry(options.registry) &&
            options.registry.plugins.has("icu"));

    const validated = validateSchemaInput(
        input,
        useIcu ? { textFormat: { validate: validateIcuMessage } } : undefined,
    );
    const hasInputError = validated.diagnostics.some((d) =>
        d.code.startsWith("E_"),
    );
    if (hasInputError) {
        return {
            ok: false,
            diagnostics: validated.diagnostics,
        };
    }

    const compileRegistry = options?.registry
        ? toCompileRegistry(options.registry)
        : undefined;
    const compiled = compileSchema(
        validated.sanitized as FormSchema,
        compileRegistry !== undefined
            ? { registry: compileRegistry }
            : undefined,
    );

    const allDiagnostics = [...validated.diagnostics, ...compiled.diagnostics];

    if (!compiled.ok) {
        return {
            ok: false,
            schema: validated.sanitized as FormSchema,
            diagnostics: allDiagnostics,
        };
    }

    return {
        ok: true,
        schema: validated.sanitized as FormSchema,
        compiled: compiled.schema,
        diagnostics: allDiagnostics,
    };
}

export function validateBuilderSchemaText(
    jsonText: string,
    options?: ValidateBuilderSchemaOptions,
): SchemaValidationResult {
    let parsed: unknown;
    try {
        parsed = JSON.parse(jsonText);
    } catch (err) {
        return {
            ok: false,
            diagnostics: [],
            parseError:
                err instanceof Error ? err.message : "Invalid JSON syntax",
        };
    }

    return validateBuilderSchema(parsed, options);
}
