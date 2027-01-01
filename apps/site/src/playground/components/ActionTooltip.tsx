import { css } from "$css";
import { Tooltip } from "@pureform/solid-web/tooltip";
import { Portal } from "@solidjs/web";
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

const tooltipTriggerFullWidthStyles = css({
    display: "flex",
    width: "100%",
    height: "100%",
    minWidth: "0",
});

const tooltipPositionerStyles = css({
    zIndex: 9999,
});

export interface ActionTooltipProps {
    readonly text: string;
    readonly disabled?: boolean;
    readonly fullWidth?: boolean;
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
                    "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
                );
                focusable?.focus();
            });
        }
    };

    const wrapClass = () =>
        props.fullWidth
            ? tooltipTriggerFullWidthStyles
            : tooltipTriggerWrapStyles;

    return (
        <Show
            when={engaged() && !props.disabled}
            fallback={
                <span
                    class={wrapClass()}
                    onPointerEnter={() => engage(false)}
                    onFocusIn={() => engage(true)}
                >
                    {props.children}
                </span>
            }
        >
            {(_ready) => (
                <Tooltip.Root defaultOpen positioning={{ strategy: "fixed" }}>
                    <Tooltip.Trigger
                        as="span"
                        ref={(el: HTMLSpanElement) => {
                            triggerHost = el;
                        }}
                        class={wrapClass()}
                    >
                        {props.children}
                    </Tooltip.Trigger>
                    <Portal>
                        <Tooltip.Positioner class={tooltipPositionerStyles}>
                            <Tooltip.Content>
                                <Tooltip.SupportingText>
                                    {props.text}
                                </Tooltip.SupportingText>
                            </Tooltip.Content>
                        </Tooltip.Positioner>
                    </Portal>
                </Tooltip.Root>
            )}
        </Show>
    );
}
