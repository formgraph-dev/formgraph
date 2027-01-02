import { isPlainObject } from "@formgraph/builder-core";
import type {
    CascadeOnChange,
    CascadeWhenEmpty,
    Node,
    OptionSourceKind,
    ProviderTrigger,
} from "@formgraph/schema";

export interface EditableCascadeConfig {
    readonly dependsOn: readonly string[];
    readonly whenEmpty?: CascadeWhenEmpty;
    readonly onChange?: CascadeOnChange;
}

export interface EditableAssetConfig {
    readonly isMulti: boolean;
    readonly storeId: string;
    readonly accept: string;
    readonly maxBytes?: number;
    readonly concurrency?: number;
    readonly maxFiles?: number;
}

export function isChoiceFieldNode(node: Node): boolean {
    if (node.kind !== "field") return false;
    const ft = node.fieldType as string;
    return ft === "choice" || ft === "multi-choice";
}

export function isAssetFieldNode(node: Node): boolean {
    if (node.kind !== "field") return false;
    const ft = node.fieldType as string;
    return ft === "asset" || ft === "multi-asset";
}

function cloneNode(node: Node): Record<string, unknown> {
    return JSON.parse(JSON.stringify(node)) as Record<string, unknown>;
}

// ── Options Source ───────────────────────────────────────────────────────────

export function readOptionsSourceKind(node: Node): OptionSourceKind {
    const raw = node as unknown as Record<string, unknown>;
    const opts = raw["options"];
    if (isPlainObject(opts)) {
        const src = opts["source"];
        if (src === "static" || src === "map" || src === "provider") {
            return src;
        }
    }
    return "static";
}

export function readMapOptions(node: Node): {
    readonly key: string;
    readonly mapJson: string;
    readonly fallbackJson: string;
} {
    const raw = node as unknown as Record<string, unknown>;
    const opts = raw["options"];
    if (!isPlainObject(opts) || opts["source"] !== "map") {
        return {
            key: "/parentField",
            mapJson: JSON.stringify(
                {
                    a: [{ value: "a1", label: "Option A1" }],
                },
                null,
                2,
            ),
            fallbackJson: "",
        };
    }
    return {
        key:
            typeof opts["key"] === "string"
                ? opts["key"]
                : JSON.stringify(opts["key"] ?? ""),
        mapJson: JSON.stringify(opts["map"] ?? {}, null, 2),
        fallbackJson: opts["fallback"]
            ? JSON.stringify(opts["fallback"], null, 2)
            : "",
    };
}

export function parseMapKey(raw: string): string | Record<string, unknown> {
    const trimmed = raw.trim();
    if (!trimmed) return "/parentField";
    if (trimmed.startsWith("{")) {
        const parsed: unknown = JSON.parse(trimmed);
        if (
            isPlainObject(parsed) &&
            typeof parsed["lang"] === "string" &&
            "expr" in parsed
        ) {
            return parsed;
        }
        throw new Error(
            'Expression key must be { "lang": "json-logic", "expr": ... }.',
        );
    }
    return trimmed;
}

export function readProviderOptions(node: Node): {
    readonly providerId: string;
    readonly trigger?: ProviderTrigger;
    readonly dependsOn: string;
    readonly queryDebounceMs?: number;
} {
    const raw = node as unknown as Record<string, unknown>;
    const opts = raw["options"];
    if (!isPlainObject(opts) || opts["source"] !== "provider") {
        return {
            providerId: "searchOptions",
            trigger: "open",
            dependsOn: "",
            queryDebounceMs: 250,
        };
    }
    const deps = Array.isArray(opts["dependsOn"])
        ? opts["dependsOn"]
              .filter((d): d is string => typeof d === "string")
              .join(", ")
        : "";
    return {
        providerId:
            typeof opts["providerId"] === "string" ? opts["providerId"] : "",
        trigger:
            opts["trigger"] === "mount" ||
            opts["trigger"] === "open" ||
            opts["trigger"] === "query"
                ? opts["trigger"]
                : undefined,
        dependsOn: deps,
        queryDebounceMs:
            typeof opts["queryDebounceMs"] === "number"
                ? opts["queryDebounceMs"]
                : undefined,
    };
}

export function withOptionsSource(
    node: Node,
    source: Record<string, unknown>,
): Node {
    const clone = cloneNode(node);
    const existing = isPlainObject(clone["options"])
        ? (clone["options"] as Record<string, unknown>)
        : undefined;
    if (existing && existing["source"] === source["source"]) {
        const merged: Record<string, unknown> = { ...existing };
        for (const [k, v] of Object.entries(source)) {
            if (v === undefined) {
                delete merged[k];
            } else {
                merged[k] = v;
            }
        }
        clone["options"] = merged;
    } else {
        const clean: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(source)) {
            if (v !== undefined) clean[k] = v;
        }
        clone["options"] = clean;
    }
    return clone as unknown as Node;
}

// ── Cascade ──────────────────────────────────────────────────────────────────

export function readCascadeConfig(node: Node): EditableCascadeConfig | null {
    const raw = node as unknown as Record<string, unknown>;
    const cascade = raw["cascade"];
    if (!isPlainObject(cascade)) return null;
    const dependsOn = Array.isArray(cascade["dependsOn"])
        ? cascade["dependsOn"].filter((d): d is string => typeof d === "string")
        : [];
    return {
        dependsOn,
        whenEmpty:
            cascade["whenEmpty"] === "disable" ||
            cascade["whenEmpty"] === "hide" ||
            cascade["whenEmpty"] === "show-empty" ||
            cascade["whenEmpty"] === "load"
                ? cascade["whenEmpty"]
                : undefined,
        onChange:
            cascade["onChange"] === "keep-if-valid" ||
            cascade["onChange"] === "clear" ||
            cascade["onChange"] === "reset" ||
            cascade["onChange"] === "keep"
                ? cascade["onChange"]
                : undefined,
    };
}

export function withCascadeConfig(
    node: Node,
    cascade: EditableCascadeConfig | null,
): Node {
    const clone = cloneNode(node);
    if (
        !cascade ||
        (cascade.dependsOn.length === 0 &&
            !cascade.whenEmpty &&
            !cascade.onChange)
    ) {
        delete clone["cascade"];
    } else {
        const existing = isPlainObject(clone["cascade"])
            ? { ...(clone["cascade"] as Record<string, unknown>) }
            : {};
        if (cascade.dependsOn.length > 0) {
            existing["dependsOn"] = [...cascade.dependsOn];
        } else {
            delete existing["dependsOn"];
        }
        if (cascade.whenEmpty) existing["whenEmpty"] = cascade.whenEmpty;
        else delete existing["whenEmpty"];
        if (cascade.onChange) existing["onChange"] = cascade.onChange;
        else delete existing["onChange"];
        clone["cascade"] = existing;
    }
    return clone as unknown as Node;
}

// ── Asset Config ─────────────────────────────────────────────────────────────

export function readAssetConfig(node: Node): EditableAssetConfig {
    const raw = node as unknown as Record<string, unknown>;
    const isMulti = raw["fieldType"] === "multi-asset";
    const accept = Array.isArray(raw["accept"])
        ? raw["accept"]
              .filter((x): x is string => typeof x === "string")
              .join(", ")
        : "";
    return {
        isMulti,
        storeId:
            typeof raw["storeId"] === "string" ? raw["storeId"] : "default",
        accept,
        maxBytes:
            typeof raw["maxBytes"] === "number" ? raw["maxBytes"] : undefined,
        concurrency:
            typeof raw["concurrency"] === "number"
                ? raw["concurrency"]
                : undefined,
        maxFiles:
            isMulti && typeof raw["maxFiles"] === "number"
                ? raw["maxFiles"]
                : undefined,
    };
}

export function withAssetConfig(
    node: Node,
    patch: Partial<Omit<EditableAssetConfig, "isMulti">>,
): Node {
    const current = readAssetConfig(node);
    const merged = { ...current, ...patch };
    const clone = cloneNode(node);

    clone["storeId"] = merged.storeId.trim() || "default";

    const acceptList = merged.accept
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    if (acceptList.length > 0) {
        clone["accept"] = acceptList;
    } else {
        delete clone["accept"];
    }

    if (merged.maxBytes !== undefined && Number.isFinite(merged.maxBytes)) {
        clone["maxBytes"] = merged.maxBytes;
    } else {
        delete clone["maxBytes"];
    }

    if (
        merged.concurrency !== undefined &&
        Number.isFinite(merged.concurrency) &&
        merged.concurrency >= 1
    ) {
        clone["concurrency"] = Math.floor(merged.concurrency);
    } else {
        delete clone["concurrency"];
    }

    if (
        current.isMulti &&
        merged.maxFiles !== undefined &&
        Number.isFinite(merged.maxFiles) &&
        merged.maxFiles >= 1
    ) {
        clone["maxFiles"] = Math.floor(merged.maxFiles);
    } else {
        delete clone["maxFiles"];
    }

    return clone as unknown as Node;
}
