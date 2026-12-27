import { css } from "$css";
import type { JSX } from "@solidjs/web";
import { createUniqueId } from "solid-js";

const markStyles = css({
    color: "primary",
});

export interface BrandMarkProps {
    readonly size?: number;
}

export function BrandMark(props: BrandMarkProps): JSX.Element {
    const size = () => props.size ?? 24;
    const maskId = `fg-brand-mark-${createUniqueId()}`;
    return (
        <svg
            class={markStyles}
            width={size()}
            height={size()}
            viewBox="0 0 32 32"
            fill="none"
            aria-hidden="true"
        >
            <defs>
                <mask id={maskId}>
                    <rect width="32" height="32" fill="white" />
                    <path
                        d="M31 9.5H15A5 5 0 0 0 10 14.5V22.5M10 18.5H20.5"
                        stroke="black"
                        stroke-width="4.6"
                        stroke-linecap="round"
                    />
                    <circle cx="20.5" cy="18.5" r="4" fill="black" />
                </mask>
            </defs>
            <rect
                x="2"
                y="2"
                width="28"
                height="28"
                rx="8"
                fill="currentColor"
                mask={`url(#${maskId})`}
            />
        </svg>
    );
}
