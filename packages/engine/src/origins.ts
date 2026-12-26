import {
    createDiagnostic,
    type Diagnostic,
    type DiagnosticCode,
    type Json,
} from "@formgraph/schema";

export type CoreOrigin =
    | "user"
    | "host"
    | "effect"
    | "computed"
    | "load"
    | "resume"
    | "external"
    | "reset"
    | "default";

export type CustomOrigin = `x-${string}`;

export type WriteOrigin = CoreOrigin | CustomOrigin;

export type ValueLayer = "default" | "loaded" | "current";

export type HistoryOriginPolicy =
    | "record"
    | "merge"
    | "skip"
    | "clear"
    | "clear-overlap";

export interface OriginPolicy {
    readonly triggersEffects: boolean;
    readonly invalidate: boolean;
    readonly runsReconciler: boolean;
    readonly marksTouched: boolean;
    readonly clearsComputedOverride: boolean;
    readonly setsComputedOverride: boolean;
    readonly targetLayer: ValueLayer;
    readonly emitsValueEvent: boolean;
    readonly clearsDirty: boolean;
    readonly updatesBaseline: boolean;
    readonly history?: HistoryOriginPolicy;
}

/**
 * Single authoritative origin policy table (docs/design/07-effects-and-computed.md §2.1).
 */
export const ORIGIN_POLICY: Readonly<Record<CoreOrigin, OriginPolicy>> =
    Object.freeze({
        user: Object.freeze({
            triggersEffects: true,
            invalidate: true,
            runsReconciler: true,
            marksTouched: false,
            clearsComputedOverride: false,
            setsComputedOverride: true,
            targetLayer: "current",
            emitsValueEvent: true,
            clearsDirty: false,
            updatesBaseline: false,
            history: "record",
        }),
        host: Object.freeze({
            triggersEffects: true,
            invalidate: true,
            runsReconciler: true,
            marksTouched: false,
            clearsComputedOverride: false,
            setsComputedOverride: true,
            targetLayer: "current",
            emitsValueEvent: true,
            clearsDirty: false,
            updatesBaseline: false,
            history: "record",
        }),
        effect: Object.freeze({
            triggersEffects: true,
            invalidate: true,
            runsReconciler: true,
            marksTouched: false,
            clearsComputedOverride: false,
            setsComputedOverride: false,
            targetLayer: "current",
            emitsValueEvent: true,
            clearsDirty: false,
            updatesBaseline: false,
            history: "merge",
        }),
        computed: Object.freeze({
            triggersEffects: false,
            invalidate: true,
            runsReconciler: true,
            marksTouched: false,
            clearsComputedOverride: false,
            setsComputedOverride: false,
            targetLayer: "current",
            emitsValueEvent: true,
            clearsDirty: false,
            updatesBaseline: false,
            history: "skip",
        }),
        load: Object.freeze({
            triggersEffects: false,
            invalidate: false,
            runsReconciler: true,
            marksTouched: false,
            clearsComputedOverride: true,
            setsComputedOverride: false,
            targetLayer: "loaded",
            emitsValueEvent: false,
            clearsDirty: true,
            updatesBaseline: true,
            history: "clear",
        }),
        resume: Object.freeze({
            triggersEffects: false,
            invalidate: false,
            runsReconciler: true,
            marksTouched: false,
            clearsComputedOverride: false,
            setsComputedOverride: false,
            targetLayer: "current",
            emitsValueEvent: false,
            clearsDirty: false,
            updatesBaseline: false,
            history: "clear",
        }),
        external: Object.freeze({
            triggersEffects: false,
            invalidate: false,
            runsReconciler: true,
            marksTouched: false,
            clearsComputedOverride: false,
            setsComputedOverride: false,
            targetLayer: "loaded",
            emitsValueEvent: false,
            clearsDirty: false,
            updatesBaseline: true,
            history: "clear-overlap",
        }),
        reset: Object.freeze({
            triggersEffects: false,
            invalidate: false,
            runsReconciler: true,
            marksTouched: false,
            clearsComputedOverride: true,
            setsComputedOverride: false,
            targetLayer: "current",
            emitsValueEvent: true,
            clearsDirty: true,
            updatesBaseline: false,
            history: "clear",
        }),
        default: Object.freeze({
            triggersEffects: false,
            invalidate: false,
            runsReconciler: true,
            marksTouched: false,
            clearsComputedOverride: false,
            setsComputedOverride: false,
            targetLayer: "default",
            emitsValueEvent: false,
            clearsDirty: false,
            updatesBaseline: false,
            history: "skip",
        }),
    });

export type ExtendableCoreOrigin = Exclude<CoreOrigin, "user" | "resume">;

export interface CustomOriginConfig {
    readonly name: CustomOrigin;
    readonly extends: ExtendableCoreOrigin;
    readonly overrides?: Partial<Omit<OriginPolicy, "targetLayer">>;
}

export class EngineDiagnosticError extends Error {
    readonly diagnostic: Diagnostic;

    constructor(code: DiagnosticCode, message: string, detail?: Json) {
        super(message);
        this.name = "EngineDiagnosticError";
        this.diagnostic = createDiagnostic(
            code,
            "call",
            message,
            detail !== undefined ? { detail } : undefined,
        );
    }
}

const CUSTOM_ORIGIN_REGEX = /^x-[A-Za-z0-9][A-Za-z0-9_-]*$/;

export function isCoreOrigin(origin: string): origin is CoreOrigin {
    return Object.hasOwn(ORIGIN_POLICY, origin);
}

export class OriginRegistry {
    readonly #custom = new Map<string, OriginPolicy>();

    constructor(customOrigins?: readonly CustomOriginConfig[]) {
        if (customOrigins) {
            for (const config of customOrigins) {
                this.register(config);
            }
        }
    }

    register(config: CustomOriginConfig): OriginPolicy {
        const name = config.name as string;
        if (isCoreOrigin(name) || !CUSTOM_ORIGIN_REGEX.test(name)) {
            throw new EngineDiagnosticError(
                "E_RESERVED_ORIGIN",
                `Custom origin '${name}' must start with 'x-' and cannot shadow a core origin.`,
                { origin: name },
            );
        }
        return this.#registerInternal(name, config);
    }

    /**
     * Internal registration path for privileged built-in plugins (e.g. "history",
     * "restore"). Still rejects core-origin collisions and duplicate names.
     */
    registerPrivileged(config: CustomOriginConfig): OriginPolicy {
        const name = config.name as string;
        if (isCoreOrigin(name)) {
            throw new EngineDiagnosticError(
                "E_RESERVED_ORIGIN",
                `Built-in plugin origin '${name}' cannot shadow a core origin.`,
                { origin: name },
            );
        }
        return this.#registerInternal(name, config);
    }

    #registerInternal(name: string, config: CustomOriginConfig): OriginPolicy {
        if (this.#custom.has(name)) {
            throw new EngineDiagnosticError(
                "E_RESERVED_ORIGIN",
                `Custom origin '${name}' is already registered.`,
                { origin: name },
            );
        }
        const baseName = config.extends as string;
        if (baseName === "user" || baseName === "resume") {
            throw new EngineDiagnosticError(
                "E_RESERVED_ORIGIN",
                `Custom origin '${name}' cannot extend reserved origin '${baseName}'.`,
                { origin: name, extends: baseName },
            );
        }
        if (!isCoreOrigin(baseName)) {
            throw new EngineDiagnosticError(
                "E_UNKNOWN_ORIGIN",
                `Custom origin '${name}' extends unknown origin '${baseName}'.`,
                { origin: name, extends: baseName },
            );
        }
        const overrides = config.overrides as
            | (Partial<OriginPolicy> & { targetLayer?: ValueLayer })
            | undefined;
        if (
            overrides?.targetLayer !== undefined &&
            overrides.targetLayer !== "current"
        ) {
            throw new EngineDiagnosticError(
                "E_RESERVED_ORIGIN",
                `Custom origin '${name}' cannot target layer '${overrides.targetLayer}'.`,
                { origin: name, targetLayer: overrides.targetLayer },
            );
        }
        const base = ORIGIN_POLICY[baseName];
        const policy: OriginPolicy = Object.freeze({
            triggersEffects: overrides?.triggersEffects ?? base.triggersEffects,
            runsReconciler: overrides?.runsReconciler ?? base.runsReconciler,
            marksTouched: overrides?.marksTouched ?? base.marksTouched,
            clearsComputedOverride:
                overrides?.clearsComputedOverride ??
                base.clearsComputedOverride,
            setsComputedOverride:
                overrides?.setsComputedOverride ?? base.setsComputedOverride,
            // Custom origins always write to `current`, never `loaded` or `default`.
            targetLayer: "current",
            emitsValueEvent: overrides?.emitsValueEvent ?? base.emitsValueEvent,
            clearsDirty: overrides?.clearsDirty ?? base.clearsDirty,
            updatesBaseline: overrides?.updatesBaseline ?? base.updatesBaseline,
            invalidate: overrides?.invalidate ?? base.invalidate,
            ...(overrides?.history !== undefined
                ? { history: overrides.history }
                : base.history !== undefined
                  ? { history: base.history }
                  : {}),
        });
        this.#custom.set(name, policy);
        return policy;
    }

    isKnown(origin: string): origin is WriteOrigin {
        return isCoreOrigin(origin) || this.#custom.has(origin);
    }

    resolve(origin: string): OriginPolicy {
        if (isCoreOrigin(origin)) {
            return ORIGIN_POLICY[origin];
        }
        const custom = this.#custom.get(origin);
        if (custom) {
            return custom;
        }
        throw new EngineDiagnosticError(
            "E_UNKNOWN_ORIGIN",
            `Unknown write origin '${origin}'.`,
            { origin },
        );
    }
}
