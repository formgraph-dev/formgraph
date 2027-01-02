import { css } from "$css";
import {
    applyLayoutDraft,
    extractLayoutDraft,
    isPlainObject,
} from "@formgraph/builder-core";
import type { Node } from "@formgraph/schema";
import { Button } from "@pureform/solid-web/button";
import { Text } from "@pureform/solid-web/text";
import { TextArea } from "@pureform/solid-web/text-area";
import { TextField } from "@pureform/solid-web/text-field";
import { Code2 } from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    Show,
    type Element as SolidElement,
} from "solid-js";

import { InspectorSection, LayoutSection } from "./InspectorSection";

const wrapStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.6rem",
});

const noticeCardStyles = css({
    padding: "0.6rem 0.7rem",
    borderRadius: "medium",
    backgroundColor: "surfaceContainerLow",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    display: "flex",
    flexDirection: "column",
    gap: "0.2rem",
});

const jsonActionsStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.4rem",
});

const errorTextStyles = css({
    color: "error",
});

const monoTextareaStyles = css({
    fontFamily: "mono",
    fontSize: "0.75rem",
});

export interface FallbackInspectorProps {
    readonly node: Node;
    readonly idError?: string | undefined;
    readonly containerTracks: number;
    readonly onUpdate: (next: Node) => boolean | void;
}

export function FallbackInspector(props: FallbackInspectorProps): SolidElement {
    const raw = createMemo(
        () => props.node as unknown as Record<string, unknown>,
    );
    const labelValue = createMemo(() => {
        const l = raw()["label"];
        return typeof l === "string" ? l : "";
    });
    const isLocalizedLabel = createMemo(() => isPlainObject(raw()["label"]));
    const layoutDraft = createMemo(() => extractLayoutDraft(raw()["layout"]));

    const [jsonText, setJsonText] = createSignal(
        JSON.stringify(props.node, null, 2),
    );
    const [jsonError, setJsonError] = createSignal<string | null>(null);
    const [dirty, setDirty] = createSignal(false);

    createEffect(
        () => props.node,
        (node) => {
            setJsonText(JSON.stringify(node, null, 2));
            setJsonError(null);
            setDirty(false);
        },
    );

    const patchNode = (mutate: (clone: Record<string, unknown>) => void) => {
        const clone = JSON.parse(JSON.stringify(props.node)) as Record<
            string,
            unknown
        >;
        mutate(clone);
        props.onUpdate(clone as unknown as Node);
    };

    const applyJson = () => {
        try {
            const parsed: unknown = JSON.parse(jsonText());
            if (
                !isPlainObject(parsed) ||
                (typeof parsed["kind"] !== "string" &&
                    typeof parsed["macro"] !== "string") ||
                typeof parsed["id"] !== "string"
            ) {
                setJsonError(
                    'Node JSON must be an object with string "id" and either "kind" or "macro".',
                );
                return;
            }
            const accepted = props.onUpdate(parsed as unknown as Node);
            if (accepted === false) {
                setJsonError(
                    "Update rejected (check for duplicate sibling ID or invalid schema state).",
                );
                return;
            }
            setJsonError(null);
            setDirty(false);
        } catch (err) {
            setJsonError(
                err instanceof Error ? err.message : "Invalid JSON syntax.",
            );
        }
    };

    const resetJson = () => {
        setJsonText(JSON.stringify(props.node, null, 2));
        setJsonError(null);
        setDirty(false);
    };

    const nodeTypeLabel = createMemo(() => {
        const obj = raw();
        if (typeof obj["macro"] === "string") {
            return `macro (${obj["macro"]})`;
        }
        const kind = props.node.kind as string;
        if (kind === "field") {
            const ft = raw()["fieldType"];
            return typeof ft === "string" ? `field (${ft})` : "field";
        }
        return kind;
    });

    return (
        <div class={wrapStyles}>
            <div class={noticeCardStyles}>
                <Text as="p" textStyle="labelMedium">
                    Generic inspector · {nodeTypeLabel()}
                </Text>
                <Text as="p" textStyle="bodySmall">
                    No specialized visual inspector is registered for this node
                    type. You can edit its ID, layout, and raw JSON safely
                    without losing custom properties.
                </Text>
            </div>

            <TextField
                variant="outlined"
                label="Node ID"
                value={props.node.id}
                error={props.idError}
                onValueChange={(d) => {
                    patchNode((clone) => {
                        clone["id"] = d.value;
                    });
                }}
            />

            <Show
                when={!isLocalizedLabel()}
                fallback={
                    <div class={noticeCardStyles}>
                        <Text as="p" textStyle="labelSmall">
                            Localized label
                        </Text>
                        <Text as="p" textStyle="bodySmall">
                            This node uses a localized label map. Edit it in the
                            Node JSON section below to preserve all locales.
                        </Text>
                    </div>
                }
            >
                <TextField
                    variant="outlined"
                    label="Label"
                    value={labelValue()}
                    onValueChange={(d) => {
                        patchNode((clone) => {
                            if (d.value.trim()) clone["label"] = d.value;
                            else delete clone["label"];
                        });
                    }}
                />
            </Show>

            <LayoutSection
                layout={layoutDraft()}
                containerTracks={props.containerTracks}
                onChange={(nextLayout) => {
                    patchNode((clone) => {
                        applyLayoutDraft(clone, nextLayout);
                    });
                }}
            />

            <InspectorSection
                title="Node JSON"
                icon={Code2}
                summary={dirty() ? "Unsaved" : undefined}
                defaultOpen
            >
                <TextArea
                    variant="outlined"
                    autoGrow
                    label="Raw node JSON"
                    rows={10}
                    class={{ input: monoTextareaStyles }}
                    value={jsonText()}
                    onValueChange={(d) => {
                        setJsonText(d.value);
                        setDirty(true);
                        setJsonError(null);
                    }}
                />
                <Show when={jsonError()}>
                    {(err) => (
                        <Text
                            as="p"
                            textStyle="bodySmall"
                            class={errorTextStyles}
                        >
                            {err()}
                        </Text>
                    )}
                </Show>
                <div class={jsonActionsStyles}>
                    <Button
                        type="button"
                        size="small"
                        variant="filled"
                        label="Apply JSON"
                        disabled={!dirty()}
                        onClick={applyJson}
                    />
                    <Button
                        type="button"
                        size="small"
                        variant="outlined"
                        label="Revert"
                        disabled={!dirty()}
                        onClick={resetJson}
                    />
                </div>
            </InspectorSection>
        </div>
    );
}
