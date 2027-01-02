import { isEditableFieldNode, isPlainObject } from "@formgraph/builder-core";
import type { Node } from "@formgraph/schema";

export const BUILTIN_INSPECTOR_MATCHERS = {
    field: (node: Node) => isEditableFieldNode(node),
    group: (node: Node) => node.kind === "group",
    content: (node: Node) => node.kind === "content",
    array: (node: Node) => node.kind === "array",
} as const;

export const FIRST_PARTY_PLUGIN_MATCHERS = {
    wizardStep: (node: Node) => node.kind === "group",
    draftRows: (node: Node) => node.kind === "array",
} as const;

export function withWizardStepFlag(node: Node, enabled: boolean): Node {
    const clone = JSON.parse(JSON.stringify(node)) as Record<string, unknown>;
    const existingOpts = isPlainObject(clone["pluginOptions"])
        ? { ...(clone["pluginOptions"] as Record<string, unknown>) }
        : {};
    const existingWizard = isPlainObject(existingOpts["wizard@1"])
        ? { ...(existingOpts["wizard@1"] as Record<string, unknown>) }
        : {};

    if (enabled) {
        existingWizard["step"] = true;
        existingOpts["wizard@1"] = existingWizard;
        clone["pluginOptions"] = existingOpts;
    } else {
        delete existingWizard["step"];
        if (Object.keys(existingWizard).length > 0) {
            existingOpts["wizard@1"] = existingWizard;
        } else {
            delete existingOpts["wizard@1"];
        }
        if (Object.keys(existingOpts).length > 0) {
            clone["pluginOptions"] = existingOpts;
        } else {
            delete clone["pluginOptions"];
        }
    }
    return clone as unknown as Node;
}
