import { css } from "$css";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { CopyButton } from "@pureform/solid-web/copy-button";
import { IconButton } from "@pureform/solid-web/icon-button";
import { Text } from "@pureform/solid-web/text";
import { RotateCcw, WandSparkles } from "lucide";
import {
    createMemo,
    createSignal,
    Show,
    type Element as SolidElement,
} from "solid-js";

import { formatPresetSchema, getPresetById } from "../presets";
import type { SchemaValidationResult } from "../validateSchema";
import { ActionTooltip } from "./ActionTooltip";
import { ConfirmDialog } from "./ConfirmDialog";

const editorContainerStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
    height: "100%",
    minHeight: "0",
});

const statusHeaderStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
});

const actionsGroupStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.15rem",
    flexShrink: 0,
});

const textareaStyles = css({
    width: "100%",
    minHeight: "28rem",
    flex: "1 1 auto",
    padding: "1rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLowest",
    color: "onSurface",
    textStyle: "code",
    resize: "vertical",
    outline: "none",
    tabSize: "2",
    _focus: {
        borderColor: "primary",
    },
});

const diagnosticsBoxStyles = css({
    padding: "0.55rem 0.75rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLow",
    display: "flex",
    flexDirection: "column",
    gap: "0.35rem",
    flexShrink: 0,
});

const statusValidStyles = css({
    color: "primary",
    fontWeight: "600",
});

const statusErrorStyles = css({
    color: "error",
    fontWeight: "600",
});

export interface SchemaEditorProps {
    readonly presetId: string;
    readonly schemaText: string;
    readonly validation: SchemaValidationResult;
    readonly onChangeSchemaText: (text: string) => void;
    readonly onFormat: () => void;
    readonly onReset: () => void;
}

export function SchemaEditor(props: SchemaEditorProps): SolidElement {
    const [confirmResetOpen, setConfirmResetOpen] = createSignal(false);
    const presetSchemaText = createMemo(() =>
        formatPresetSchema(getPresetById(props.presetId).schema),
    );
    const canReset = createMemo(() => props.schemaText !== presetSchemaText());

    const errorCount = createMemo(
        () =>
            (props.validation.parseError ? 1 : 0) +
            props.validation.diagnostics.filter((d) => d.code.startsWith("E_"))
                .length,
    );

    const warningCount = createMemo(
        () =>
            props.validation.diagnostics.filter((d) => d.code.startsWith("W_"))
                .length,
    );

    return (
        <div class={editorContainerStyles}>
            <div class={diagnosticsBoxStyles}>
                <div class={statusHeaderStyles}>
                    <div role="status" aria-live="polite">
                        <Show
                            when={props.validation.ok}
                            fallback={
                                <Text
                                    as="p"
                                    textStyle="labelMedium"
                                    class={statusErrorStyles}
                                >
                                    Schema invalid ({errorCount()} error
                                    {errorCount() === 1 ? "" : "s"}) — preview
                                    shows last valid schema
                                </Text>
                            }
                        >
                            {(_shown) => (
                                <Text
                                    as="p"
                                    textStyle="labelMedium"
                                    class={statusValidStyles}
                                >
                                    Valid FormGraph 1.0 schema
                                    {warningCount() > 0
                                        ? ` (${warningCount()} warning${warningCount() === 1 ? "" : "s"})`
                                        : ""}
                                </Text>
                            )}
                        </Show>
                    </div>

                    <div class={actionsGroupStyles}>
                        <ActionTooltip text="Format JSON">
                            <IconButton
                                type="button"
                                size="xsmall"
                                aria-label="Format JSON schema"
                                icon={
                                    <LucideIcon icon={WandSparkles} size={15} />
                                }
                                onClick={() => props.onFormat()}
                            />
                        </ActionTooltip>
                        <ActionTooltip text="Reset schema">
                            <IconButton
                                type="button"
                                size="xsmall"
                                color="error"
                                aria-label="Reset schema"
                                disabled={!canReset()}
                                icon={<LucideIcon icon={RotateCcw} size={15} />}
                                onClick={() => setConfirmResetOpen(true)}
                            />
                        </ActionTooltip>
                        <ActionTooltip text="Copy JSON schema">
                            <CopyButton
                                size="xsmall"
                                value={props.schemaText}
                                aria-label="Copy JSON schema"
                            />
                        </ActionTooltip>
                    </div>
                </div>
            </div>

            <textarea
                aria-label="FormGraph JSON schema editor"
                class={textareaStyles}
                spellcheck={false}
                value={props.schemaText}
                onInput={(e) => props.onChangeSchemaText(e.currentTarget.value)}
            />

            <ConfirmDialog
                open={confirmResetOpen()}
                headline="Reset schema?"
                body="Discard your edits and restore the selected preset schema?"
                confirmLabel="Reset"
                onCancel={() => setConfirmResetOpen(false)}
                onConfirm={() => {
                    setConfirmResetOpen(false);
                    props.onReset();
                }}
            />
        </div>
    );
}
