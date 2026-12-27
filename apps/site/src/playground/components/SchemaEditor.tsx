import { css } from "$css";
import { Button } from "@pureform/solid-web/button";
import { CopyButton } from "@pureform/solid-web/copy-button";
import { Select } from "@pureform/solid-web/select";
import { Text } from "@pureform/solid-web/text";
import {
    createMemo,
    createSignal,
    For,
    Show,
    type Element as SolidElement,
} from "solid-js";

import {
    formatPresetSchema,
    getPresetById,
    PLAYGROUND_PRESETS,
} from "../presets";
import type { SchemaValidationResult } from "../validateSchema";
import { ConfirmDialog } from "./ConfirmDialog";

const editorContainerStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
    height: "100%",
    minHeight: "0",
});

const toolbarStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
});

const toolbarGroupStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.5rem",
});

const presetSelectWrapStyles = css({
    minWidth: "12rem",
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
    padding: "0.75rem 1rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLow",
    display: "flex",
    flexDirection: "column",
    gap: "0.35rem",
    maxHeight: "10rem",
    overflowY: "auto",
});

const statusValidStyles = css({
    color: "primary",
    fontWeight: "600",
});

const statusErrorStyles = css({
    color: "error",
    fontWeight: "600",
});

const diagRowStyles = css({
    display: "flex",
    alignItems: "baseline",
    gap: "0.5rem",
    textStyle: "code",
    fontSize: "0.8rem",
});

export interface SchemaEditorProps {
    readonly presetId: string;
    readonly schemaText: string;
    readonly validation: SchemaValidationResult;
    readonly onSelectPreset: (id: string) => void;
    readonly onChangeSchemaText: (text: string) => void;
    readonly onFormat: () => void;
    readonly onReset: () => void;
}

export function SchemaEditor(props: SchemaEditorProps): SolidElement {
    const [confirmResetOpen, setConfirmResetOpen] = createSignal(false);
    const presetItems = createMemo(() =>
        PLAYGROUND_PRESETS.map((p) => ({ value: p.id, label: p.title })),
    );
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
            <div class={toolbarStyles}>
                <div class={toolbarGroupStyles}>
                    <div class={presetSelectWrapStyles}>
                        <Select
                            variant="outlined"
                            label="Preset"
                            aria-label="Choose schema preset"
                            value={props.presetId}
                            items={presetItems()}
                            onValueChange={(d) => {
                                if (d.value) props.onSelectPreset(d.value);
                            }}
                        />
                    </div>
                </div>
                <div class={toolbarGroupStyles}>
                    <Button
                        variant="outlined"
                        label="Format"
                        onClick={() => props.onFormat()}
                    />
                    <Button
                        variant="text"
                        color="error"
                        label="Reset"
                        disabled={!canReset()}
                        onClick={() => setConfirmResetOpen(true)}
                    />
                    <CopyButton
                        value={props.schemaText}
                        aria-label="Copy JSON schema"
                    />
                </div>
            </div>

            <textarea
                aria-label="FormGraph JSON schema editor"
                class={textareaStyles}
                spellcheck={false}
                value={props.schemaText}
                onInput={(e) => props.onChangeSchemaText(e.currentTarget.value)}
            />

            <div class={diagnosticsBoxStyles} role="status" aria-live="polite">
                <Show
                    when={props.validation.ok}
                    fallback={
                        <Text
                            as="p"
                            textStyle="labelMedium"
                            class={statusErrorStyles}
                        >
                            Schema invalid ({errorCount()} error
                            {errorCount() === 1 ? "" : "s"}) — preview shows
                            last valid schema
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

                <Show when={props.validation.parseError}>
                    {(parseErr) => (
                        <div class={diagRowStyles}>
                            <span class={statusErrorStyles}>JSON</span>
                            <span>{parseErr()}</span>
                        </div>
                    )}
                </Show>

                <For
                    each={props.validation.diagnostics}
                    keyed={(d) =>
                        `${d.code}:${d.location?.pointer ?? d.location?.schemaPath ?? ""}:${d.message}`
                    }
                >
                    {(diag) => (
                        <div class={diagRowStyles}>
                            <span
                                class={
                                    diag().code.startsWith("E_")
                                        ? statusErrorStyles
                                        : statusValidStyles
                                }
                            >
                                {diag().code}
                            </span>
                            <Show
                                when={
                                    diag().location?.pointer ??
                                    diag().location?.schemaPath
                                }
                            >
                                {(p) => <span>[{p()}]</span>}
                            </Show>
                            <span>{diag().message}</span>
                        </div>
                    )}
                </For>
            </div>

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
