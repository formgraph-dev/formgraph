import { Button } from "@pureform/solid-web/button";
import { Dialog } from "@pureform/solid-web/dialog";
import type { Element as SolidElement } from "solid-js";

export interface ConfirmDialogProps {
    readonly open: boolean;
    readonly headline: string;
    readonly body: string;
    readonly confirmLabel?: string;
    readonly cancelLabel?: string;
    readonly onCancel: () => void;
    readonly onConfirm: () => void;
}

export function ConfirmDialog(props: ConfirmDialogProps): SolidElement {
    return (
        <Dialog
            role="alertdialog"
            open={props.open}
            onOpenChange={(d) => {
                if (!d.open) props.onCancel();
            }}
            headline={props.headline}
            body={props.body}
            actions={
                <>
                    <Button
                        type="button"
                        variant="text"
                        label={props.cancelLabel ?? "Cancel"}
                        onClick={() => props.onCancel()}
                    />
                    <Button
                        type="button"
                        variant="filled"
                        color="error"
                        label={props.confirmLabel ?? "Confirm"}
                        onClick={() => props.onConfirm()}
                    />
                </>
            }
        />
    );
}
