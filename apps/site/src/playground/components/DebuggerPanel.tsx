import { css } from "$css";
import {
    mountDevtools,
    type DebugApi,
    type DevtoolsHandle,
} from "@formgraph/devtools";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { TagsInput } from "@pureform/solid-web/tags-input";
import { Text } from "@pureform/solid-web/text";
import { EyeOff, Play, Shield } from "lucide";
import {
    createEffect,
    createSignal,
    Show,
    type Element as SolidElement,
} from "solid-js";

import { InspectorSection } from "./InspectorSection";

const panelStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
    height: "100%",
    minHeight: "0",
});

const pausedStateStyles = css({
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center",
    gap: "0.65rem",
    padding: "2rem 1.25rem",
    borderRadius: "medium",
    borderWidth: "1px",
    borderStyle: "dashed",
    borderColor: "outlineVariant",
    backgroundColor: "surfaceContainerLow",
});

const pausedIconWrapStyles = css({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "2.75rem",
    height: "2.75rem",
    borderRadius: "full",
    backgroundColor: "secondaryContainer",
    color: "onSecondaryContainer",
});

const mutedTextStyles = css({
    color: "onSurfaceVariant",
    maxWidth: "24rem",
});

const mountHostStyles = css({
    flex: "1 1 0",
    minHeight: "30rem",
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
    readonly onSwitchToLive?: () => void;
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

    return (
        <div class={panelStyles}>
            <InspectorSection
                title="Value Redaction"
                icon={Shield}
                summary={
                    props.redactPaths.length > 0
                        ? `${props.redactPaths.length} prefix${props.redactPaths.length === 1 ? "" : "es"}`
                        : "off"
                }
            >
                <TagsInput
                    variant="outlined"
                    label="Redacted JSON Pointer prefixes"
                    placeholder="/payment/card"
                    supportingText="Prefixes redacted from captured debug events and state snapshots."
                    value={[...props.redactPaths]}
                    onValueChange={(d) => {
                        const normalized = Array.from(
                            new Set(
                                d.value
                                    .map((raw) => raw.trim())
                                    .filter(Boolean)
                                    .map((raw) =>
                                        raw.startsWith("/") ? raw : `/${raw}`,
                                    ),
                            ),
                        );
                        props.onChangeRedactPaths(normalized);
                    }}
                />
            </InspectorSection>

            <Show
                when={props.debugApi}
                fallback={
                    <div class={pausedStateStyles}>
                        <div class={pausedIconWrapStyles}>
                            <LucideIcon icon={EyeOff} size={20} />
                        </div>
                        <Text as="h3" textStyle="titleSmall">
                            Debugger paused in Edit mode
                        </Text>
                        <Text
                            as="p"
                            textStyle="bodySmall"
                            class={mutedTextStyles}
                        >
                            FormGraph&apos;s reactive DAG and event stream only
                            run in Live mode. Switch to Live mode to inspect
                            live values, dependency edges, and captured events.
                        </Text>
                        <Show when={props.onSwitchToLive}>
                            <Button
                                type="button"
                                variant="filled"
                                size="small"
                                label="Switch to Live mode"
                                icon={<LucideIcon icon={Play} size={15} />}
                                onClick={() => props.onSwitchToLive?.()}
                            />
                        </Show>
                    </div>
                }
            >
                <div
                    ref={setHostEl}
                    class={mountHostStyles}
                    aria-label="FormGraph visual debugger"
                />
            </Show>
        </div>
    );
}
