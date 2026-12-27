import { css } from "$css";
import {
    mountDevtools,
    type DebugApi,
    type DevtoolsHandle,
} from "@formgraph/devtools";
import { Card } from "@pureform/solid-web/card";
import { Text } from "@pureform/solid-web/text";
import { TextField } from "@pureform/solid-web/text-field";
import {
    createEffect,
    createSignal,
    untrack,
    type Element as SolidElement,
} from "solid-js";

const panelStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.9rem",
});

const controlsCardStyles = css({
    padding: "0.9rem 1rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
});

const mountHostStyles = css({
    minHeight: "28rem",
    borderRadius: "medium",
    overflow: "hidden",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
});

export interface DebuggerPanelProps {
    readonly debugApi: DebugApi | null;
    readonly redactPaths: readonly string[];
    readonly onChangeRedactPaths: (paths: readonly string[]) => void;
}

export function DebuggerPanel(props: DebuggerPanelProps): SolidElement {
    const [hostEl, setHostEl] = createSignal<HTMLDivElement | null>(null);

    createEffect(
        () => [hostEl(), props.debugApi] as const,
        ([el, api]) => {
            if (typeof document === "undefined") return;
            if (!el || !api) return;

            const handle: DevtoolsHandle = mountDevtools(el, {
                source: api,
                initialTab: "state",
            });

            return () => {
                handle.dispose();
            };
        },
    );

    const [redactDraft, setRedactDraft] = createSignal(
        untrack(() => props.redactPaths.join(", ")),
    );

    createEffect(
        () => props.redactPaths.join(", "),
        (serialized) => {
            const currentParsed = redactDraft()
                .split(",")
                .map((p) => p.trim())
                .filter(Boolean)
                .join(", ");
            if (currentParsed !== serialized) {
                setRedactDraft(serialized);
            }
        },
    );

    return (
        <div class={panelStyles}>
            <Card.Root variant="outlined">
                <div class={controlsCardStyles}>
                    <Text as="p" textStyle="labelMedium">
                        Debug Plugin Redaction Prefixes (JSON Pointers)
                    </Text>
                    <TextField
                        variant="outlined"
                        label="Redacted value prefixes (comma-separated)"
                        placeholder="/ssn, /payment/card"
                        value={redactDraft()}
                        onValueChange={(d) => {
                            setRedactDraft(d.value);
                            const paths = d.value
                                .split(",")
                                .map((p) => p.trim())
                                .filter(Boolean);
                            props.onChangeRedactPaths(paths);
                        }}
                    />
                </div>
            </Card.Root>

            <div
                ref={setHostEl}
                class={mountHostStyles}
                aria-label="FormGraph visual debugger"
            />
        </div>
    );
}
