import { css } from "$css";
import { Tooltip } from "@pureform/solid-web/tooltip";
import type { Element as SolidElement } from "solid-js";

const tooltipTriggerWrapStyles = css({
    display: "inline-flex",
});

export interface ActionTooltipProps {
    readonly text: string;
    readonly children: SolidElement;
}

export function ActionTooltip(props: ActionTooltipProps): SolidElement {
    return (
        <Tooltip.Root>
            <Tooltip.Trigger as="span" class={tooltipTriggerWrapStyles}>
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
    );
}
