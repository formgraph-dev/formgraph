import { css } from "$css";
import { Tooltip } from "@pureform/solid-web/tooltip";
import {
    createEffect,
    createSignal,
    Show,
    type Element as SolidElement,
} from "solid-js";

const tooltipTriggerWrapStyles = css({
    display: "inline-flex",
    minWidth: "0",
    maxWidth: "100%",
});

export interface ActionTooltipProps {
    readonly text: string;
    readonly disabled?: boolean;
    readonly children: SolidElement;
}

export function ActionTooltip(props: ActionTooltipProps): SolidElement {
    const [engaged, setEngaged] = createSignal(false);
    let triggerHost: HTMLSpanElement | undefined;

    createEffect(
        () => props.disabled,
        (disabled) => {
            if (disabled) setEngaged(false);
        },
    );

    const engage = (restoreFocus: boolean) => {
        if (props.disabled) return;
        setEngaged(true);
        if (restoreFocus) {
            queueMicrotask(() => {
                const focusable = triggerHost?.querySelector<HTMLElement>(
                    "button:not([disabled]), [tabindex]:not([tabindex='-1'])",
                );
                focusable?.focus();
            });
        }
    };

    return (
        <Show
            when={engaged() && !props.disabled}
            fallback={
                <span
                    class={tooltipTriggerWrapStyles}
                    onPointerEnter={() => engage(false)}
                    onFocusIn={() => engage(true)}
                >
                    {props.children}
                </span>
            }
        >
            {(_ready) => (
                <Tooltip.Root defaultOpen>
                    <Tooltip.Trigger
                        as="span"
                        ref={(el: HTMLSpanElement) => {
                            triggerHost = el;
                        }}
                        class={tooltipTriggerWrapStyles}
                    >
                        {props.children}
                    </Tooltip.Trigger>
                    <Tooltip.Positioner>
                        <Tooltip.Content>
                            <Tooltip.SupportingText>
                                {props.text}
                            </Tooltip.SupportingText>
                        </Tooltip.Content>
                    </Tooltip.Positioner>
                </Tooltip.Root>
            )}
        </Show>
    );
}
