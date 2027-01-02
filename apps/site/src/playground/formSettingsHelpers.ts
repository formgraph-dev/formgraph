import { isPlainObject } from "@formgraph/builder-core";
import type {
    ConflictPolicy,
    DisabledPolicy,
    HiddenPolicy,
    LoadMissingPolicy,
    Node,
    ReloadPolicy,
    RevalidationMode,
    SubmissionMode,
    ValidationMode,
} from "@formgraph/schema";

export interface EditableFormPolicies {
    readonly whenHidden?: HiddenPolicy;
    readonly whenDisabled?: DisabledPolicy;
}

export interface EditableFormValidation {
    readonly mode?: ValidationMode;
    readonly revalidate?: RevalidationMode;
    readonly bail?: boolean;
}

export interface EditableFormLoad {
    readonly entitySourceId: string;
    readonly paramKey: string;
    readonly reloadPolicy?: ReloadPolicy;
    readonly missing?: LoadMissingPolicy;
}

export interface EditableFormSubmission {
    readonly targetId: string;
    readonly mode?: SubmissionMode;
    readonly awaitAsync?: boolean;
    readonly conflicts?: ConflictPolicy;
    readonly timeoutMs?: number;
}

export interface EditableFormSettings {
    readonly policies: EditableFormPolicies;
    readonly validation: EditableFormValidation;
    readonly load: EditableFormLoad | null;
    readonly submission: EditableFormSubmission | null;
    readonly localeSourceId: string;
    readonly localesJson: string;
}

export type LocalizableProp = "label" | "description" | "placeholder";

export interface EditableLocalizableValue {
    readonly isLocalized: boolean;
    readonly text: string;
    readonly key: string;
    readonly defaultText: string;
}

export function readFormSettings(schemaText: string): EditableFormSettings {
    const empty: EditableFormSettings = {
        policies: {},
        validation: {},
        load: null,
        submission: null,
        localeSourceId: "",
        localesJson: "",
    };
    let parsed: unknown;
    try {
        parsed = JSON.parse(schemaText);
    } catch {
        return empty;
    }
    if (!isPlainObject(parsed)) return empty;

    const rawPolicies = isPlainObject(parsed["policies"])
        ? parsed["policies"]
        : {};
    const policies: EditableFormPolicies = {
        whenHidden:
            rawPolicies["whenHidden"] === "keep" ||
            rawPolicies["whenHidden"] === "exclude" ||
            rawPolicies["whenHidden"] === "clear"
                ? rawPolicies["whenHidden"]
                : undefined,
        whenDisabled:
            rawPolicies["whenDisabled"] === "keep" ||
            rawPolicies["whenDisabled"] === "exclude"
                ? rawPolicies["whenDisabled"]
                : undefined,
    };

    const rawVal = isPlainObject(parsed["validation"])
        ? parsed["validation"]
        : {};
    const validation: EditableFormValidation = {
        mode:
            rawVal["mode"] === "change" ||
            rawVal["mode"] === "blur" ||
            rawVal["mode"] === "submit" ||
            rawVal["mode"] === "touched"
                ? rawVal["mode"]
                : undefined,
        revalidate:
            rawVal["revalidate"] === "change" ||
            rawVal["revalidate"] === "blur" ||
            rawVal["revalidate"] === "submit"
                ? rawVal["revalidate"]
                : undefined,
        bail: typeof rawVal["bail"] === "boolean" ? rawVal["bail"] : undefined,
    };

    const rawLoad = isPlainObject(parsed["load"]) ? parsed["load"] : null;
    const load: EditableFormLoad | null = rawLoad
        ? {
              entitySourceId:
                  typeof rawLoad["entitySourceId"] === "string"
                      ? rawLoad["entitySourceId"]
                      : "",
              paramKey:
                  typeof rawLoad["paramKey"] === "string"
                      ? rawLoad["paramKey"]
                      : "",
              reloadPolicy:
                  rawLoad["reloadPolicy"] === "preserve-edits" ||
                  rawLoad["reloadPolicy"] === "replace" ||
                  rawLoad["reloadPolicy"] === "replace-unchanged"
                      ? rawLoad["reloadPolicy"]
                      : undefined,
              missing:
                  rawLoad["missing"] === "default" ||
                  rawLoad["missing"] === "empty"
                      ? rawLoad["missing"]
                      : undefined,
          }
        : null;

    const rawSub = isPlainObject(parsed["submission"])
        ? parsed["submission"]
        : null;
    const submission: EditableFormSubmission | null = rawSub
        ? {
              targetId:
                  typeof rawSub["targetId"] === "string"
                      ? rawSub["targetId"]
                      : "",
              mode:
                  rawSub["mode"] === "full" || rawSub["mode"] === "patch"
                      ? rawSub["mode"]
                      : undefined,
              awaitAsync:
                  typeof rawSub["awaitAsync"] === "boolean"
                      ? rawSub["awaitAsync"]
                      : undefined,
              conflicts:
                  rawSub["conflicts"] === "block" ||
                  rawSub["conflicts"] === "allow"
                      ? rawSub["conflicts"]
                      : undefined,
              timeoutMs:
                  typeof rawSub["timeoutMs"] === "number"
                      ? rawSub["timeoutMs"]
                      : undefined,
          }
        : null;

    const localeSourceId =
        typeof parsed["localeSourceId"] === "string"
            ? parsed["localeSourceId"]
            : "";
    const localesJson = isPlainObject(parsed["locales"])
        ? JSON.stringify(parsed["locales"], null, 2)
        : "";

    return {
        policies,
        validation,
        load,
        submission,
        localeSourceId,
        localesJson,
    };
}

export function mutateFormSchemaJson(
    schemaText: string,
    mutate: (schema: Record<string, unknown>) => void,
): string | null {
    try {
        const parsed: unknown = JSON.parse(schemaText);
        if (!isPlainObject(parsed)) return null;
        const clone = { ...parsed };
        mutate(clone);
        return JSON.stringify(clone, null, 2);
    } catch {
        return null;
    }
}

export function readLocalizableProp(
    node: Node,
    prop: LocalizableProp,
): EditableLocalizableValue {
    const raw = node as unknown as Record<string, unknown>;
    const val = raw[prop];
    if (
        isPlainObject(val) &&
        (typeof val["key"] === "string" || typeof val["default"] === "string")
    ) {
        return {
            isLocalized: true,
            text: typeof val["default"] === "string" ? val["default"] : "",
            key: typeof val["key"] === "string" ? val["key"] : "",
            defaultText:
                typeof val["default"] === "string" ? val["default"] : "",
        };
    }
    const text = typeof val === "string" ? val : "";
    return {
        isLocalized: false,
        text,
        key: "",
        defaultText: text,
    };
}

export function withLocalizableProp(
    node: Node,
    prop: LocalizableProp,
    next:
        | { readonly localized: false; readonly text: string }
        | {
              readonly localized: true;
              readonly key: string;
              readonly defaultText: string;
          },
): Node {
    const clone = JSON.parse(JSON.stringify(node)) as Record<string, unknown>;
    if (!next.localized) {
        if (next.text.trim()) {
            clone[prop] = next.text;
        } else {
            delete clone[prop];
        }
    } else {
        const existing = isPlainObject(clone[prop])
            ? { ...(clone[prop] as Record<string, unknown>) }
            : {};
        const key = next.key.trim() || `${node.id}.${prop}`;
        existing["key"] = key;
        existing["default"] = next.defaultText;
        clone[prop] = existing;
    }
    return clone as unknown as Node;
}
