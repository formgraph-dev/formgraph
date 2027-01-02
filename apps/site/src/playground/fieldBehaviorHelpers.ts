import { isPlainObject } from "@formgraph/builder-core";
import type {
    CoreEffectAction,
    CoreSeverity,
    EffectEvent,
    Node,
    ValidationTrigger,
} from "@formgraph/schema";

export interface EditableValidationRule {
    readonly type: string;
    readonly value?: unknown;
    readonly message?: string;
    readonly severity?: CoreSeverity;
    readonly trigger?: ValidationTrigger;
    readonly extra?: Record<string, unknown>;
}

export interface EditableAsyncValidationRule {
    readonly sourceId: string;
    readonly debounceMs?: number;
    readonly trigger?: ValidationTrigger;
    readonly severity?: CoreSeverity;
    readonly pendingMessage?: string;
    readonly include?: readonly string[];
    readonly extra?: Record<string, unknown>;
}

export interface EditableComputedConfig {
    readonly exprJson: string;
    readonly overridable: boolean;
}

export interface EditableEffect {
    readonly on?: EffectEvent;
    readonly target: string;
    readonly action: string;
    readonly valueJson?: string;
    readonly extra?: Record<string, unknown>;
}

export const COMMON_VALIDATION_TYPES = [
    "required",
    "min-length",
    "max-length",
    "pattern",
    "email",
    "url",
    "min",
    "max",
    "step",
    "min-items",
    "max-items",
    "in-options",
    "accept",
    "max-bytes",
    "equals",
    "expr",
] as const;

export function isFieldNode(node: Node): boolean {
    return node.kind === "field";
}

function cloneNode(node: Node): Record<string, unknown> {
    return JSON.parse(JSON.stringify(node)) as Record<string, unknown>;
}

// ── Default Value ────────────────────────────────────────────────────────────

export function readDefaultValue(node: Node): {
    readonly defined: boolean;
    readonly rawJson: string;
} {
    const raw = node as unknown as Record<string, unknown>;
    if (!("defaultValue" in raw) || raw["defaultValue"] === undefined) {
        return { defined: false, rawJson: "" };
    }
    return {
        defined: true,
        rawJson: JSON.stringify(raw["defaultValue"], null, 2),
    };
}

export function withDefaultValue(node: Node, value: unknown): Node {
    const clone = cloneNode(node);
    if (value === undefined) {
        delete clone["defaultValue"];
    } else {
        clone["defaultValue"] = value;
    }
    return clone as unknown as Node;
}

// ── Sync Validations ─────────────────────────────────────────────────────────

export function readValidations(node: Node): readonly EditableValidationRule[] {
    const raw = node as unknown as Record<string, unknown>;
    const list = raw["validations"];
    if (!Array.isArray(list)) return [];
    const result: EditableValidationRule[] = [];
    for (const item of list) {
        if (!isPlainObject(item) || typeof item["type"] !== "string") continue;
        const extra: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(item)) {
            if (
                k !== "type" &&
                k !== "value" &&
                k !== "message" &&
                k !== "severity" &&
                k !== "trigger"
            ) {
                extra[k] = v;
            }
        }
        const isCoreSeverity =
            item["severity"] === "error" ||
            item["severity"] === "warning" ||
            item["severity"] === "info";
        if (
            item["message"] !== undefined &&
            typeof item["message"] !== "string"
        ) {
            extra["message"] = item["message"];
        }
        if (item["severity"] !== undefined && !isCoreSeverity) {
            extra["severity"] = item["severity"];
        }
        result.push({
            type: item["type"],
            value: item["value"],
            message:
                typeof item["message"] === "string"
                    ? item["message"]
                    : undefined,
            severity: isCoreSeverity
                ? (item["severity"] as CoreSeverity)
                : undefined,
            trigger:
                item["trigger"] === "change" ||
                item["trigger"] === "blur" ||
                item["trigger"] === "submit"
                    ? item["trigger"]
                    : undefined,
            extra: Object.keys(extra).length > 0 ? extra : undefined,
        });
    }
    return result;
}

export function withValidations(
    node: Node,
    rules: readonly EditableValidationRule[],
): Node {
    const clone = cloneNode(node);
    if (rules.length === 0) {
        delete clone["validations"];
    } else {
        clone["validations"] = rules.map((r) => {
            const entry: Record<string, unknown> = {
                ...r.extra,
                type: r.type,
            };
            if (r.value !== undefined) entry["value"] = r.value;
            if (r.message !== undefined && r.message.trim() !== "") {
                entry["message"] = r.message;
            }
            if (r.severity) entry["severity"] = r.severity;
            if (r.trigger) entry["trigger"] = r.trigger;
            return entry;
        });
    }
    return clone as unknown as Node;
}

// ── Async Validations ────────────────────────────────────────────────────────

export function readAsyncValidations(
    node: Node,
): readonly EditableAsyncValidationRule[] {
    const raw = node as unknown as Record<string, unknown>;
    const list = raw["asyncValidations"];
    if (!Array.isArray(list)) return [];
    const result: EditableAsyncValidationRule[] = [];
    for (const item of list) {
        if (!isPlainObject(item) || typeof item["sourceId"] !== "string") {
            continue;
        }
        const extra: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(item)) {
            if (
                k !== "sourceId" &&
                k !== "debounceMs" &&
                k !== "trigger" &&
                k !== "severity" &&
                k !== "pendingMessage" &&
                k !== "include"
            ) {
                extra[k] = v;
            }
        }
        const isCoreSeverity =
            item["severity"] === "error" ||
            item["severity"] === "warning" ||
            item["severity"] === "info";
        if (
            item["pendingMessage"] !== undefined &&
            typeof item["pendingMessage"] !== "string"
        ) {
            extra["pendingMessage"] = item["pendingMessage"];
        }
        if (item["severity"] !== undefined && !isCoreSeverity) {
            extra["severity"] = item["severity"];
        }
        result.push({
            sourceId: item["sourceId"],
            debounceMs:
                typeof item["debounceMs"] === "number"
                    ? item["debounceMs"]
                    : undefined,
            trigger:
                item["trigger"] === "change" ||
                item["trigger"] === "blur" ||
                item["trigger"] === "submit"
                    ? item["trigger"]
                    : undefined,
            severity: isCoreSeverity
                ? (item["severity"] as CoreSeverity)
                : undefined,
            pendingMessage:
                typeof item["pendingMessage"] === "string"
                    ? item["pendingMessage"]
                    : undefined,
            include: Array.isArray(item["include"])
                ? item["include"].filter(
                      (x): x is string => typeof x === "string",
                  )
                : undefined,
            extra: Object.keys(extra).length > 0 ? extra : undefined,
        });
    }
    return result;
}

export function withAsyncValidations(
    node: Node,
    rules: readonly EditableAsyncValidationRule[],
): Node {
    const clone = cloneNode(node);
    if (rules.length === 0) {
        delete clone["asyncValidations"];
    } else {
        clone["asyncValidations"] = rules.map((r) => {
            const entry: Record<string, unknown> = {
                ...r.extra,
                sourceId: r.sourceId,
            };
            if (r.debounceMs !== undefined && Number.isFinite(r.debounceMs)) {
                entry["debounceMs"] = r.debounceMs;
            }
            if (r.trigger) entry["trigger"] = r.trigger;
            if (r.severity) entry["severity"] = r.severity;
            if (
                r.pendingMessage !== undefined &&
                r.pendingMessage.trim() !== ""
            ) {
                entry["pendingMessage"] = r.pendingMessage;
            }
            if (r.include && r.include.length > 0) {
                entry["include"] = [...r.include];
            }
            return entry;
        });
    }
    return clone as unknown as Node;
}

// ── Computed ─────────────────────────────────────────────────────────────────

export function readComputed(node: Node): EditableComputedConfig | null {
    const raw = node as unknown as Record<string, unknown>;
    const comp = raw["computed"];
    if (!isPlainObject(comp) || !("expr" in comp)) return null;
    return {
        exprJson: JSON.stringify(comp["expr"], null, 2),
        overridable: comp["overridable"] === true,
    };
}

export function withComputed(
    node: Node,
    config: { readonly expr: unknown; readonly overridable: boolean } | null,
): Node {
    const clone = cloneNode(node);
    if (!config) {
        delete clone["computed"];
    } else {
        const existing = isPlainObject(clone["computed"])
            ? { ...(clone["computed"] as Record<string, unknown>) }
            : {};
        existing["expr"] = config.expr;
        if (config.overridable) {
            existing["overridable"] = true;
        } else {
            delete existing["overridable"];
        }
        clone["computed"] = existing;
    }
    return clone as unknown as Node;
}

// ── Effects ──────────────────────────────────────────────────────────────────

export function readEffects(node: Node): readonly EditableEffect[] {
    const raw = node as unknown as Record<string, unknown>;
    const list = raw["effects"];
    if (!Array.isArray(list)) return [];
    const result: EditableEffect[] = [];
    for (const item of list) {
        if (
            !isPlainObject(item) ||
            typeof item["target"] !== "string" ||
            typeof item["action"] !== "string"
        ) {
            continue;
        }
        const extra: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(item)) {
            if (
                k !== "on" &&
                k !== "target" &&
                k !== "action" &&
                k !== "value"
            ) {
                extra[k] = v;
            }
        }
        result.push({
            on:
                item["on"] === "change" || item["on"] === "blur"
                    ? item["on"]
                    : undefined,
            target: item["target"],
            action: item["action"],
            valueJson:
                "value" in item && item["value"] !== undefined
                    ? JSON.stringify(item["value"])
                    : undefined,
            extra: Object.keys(extra).length > 0 ? extra : undefined,
        });
    }
    return result;
}

export function withEffects(
    node: Node,
    effects: readonly EditableEffect[],
): Node {
    const clone = cloneNode(node);
    if (effects.length === 0) {
        delete clone["effects"];
    } else {
        clone["effects"] = effects.map((e) => {
            const entry: Record<string, unknown> = {
                ...e.extra,
                target: e.target,
                action: e.action,
            };
            if (e.on) entry["on"] = e.on;
            if (e.valueJson !== undefined && e.valueJson.trim() !== "") {
                try {
                    entry["value"] = JSON.parse(e.valueJson);
                } catch {
                    entry["value"] = e.valueJson;
                }
            }
            return entry;
        });
    }
    return clone as unknown as Node;
}
