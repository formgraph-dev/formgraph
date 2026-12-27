import type { JSX } from "@solidjs/web";

export interface BrandMarkProps {
    readonly size?: number;
}

export function BrandMark(props: BrandMarkProps): JSX.Element {
    const size = () => props.size ?? 24;
    return (
        <svg
            width={size()}
            height={size()}
            viewBox="0 0 32 32"
            fill="none"
            aria-hidden="true"
        >
            <rect
                width="32"
                height="32"
                rx="8"
                fill="currentColor"
                opacity="0.12"
            />
            <circle cx="9" cy="10" r="3" fill="#38bdf8" />
            <circle cx="23" cy="10" r="3" fill="#a78bfa" />
            <circle cx="16" cy="22" r="3.5" fill="#34d399" />
            <path
                d="M11.6 11.4L14.2 19.2M20.4 11.4L17.8 19.2M12 10H20"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
            />
        </svg>
    );
}
