const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export interface FlipRunOptions {
    readonly scrollToNew?: boolean;
}

export interface FlipAnimator {
    readonly register: (key: string, el: HTMLElement | undefined) => void;
    readonly unregister: (key: string) => void;
    readonly run: (mutate: () => void, opts?: FlipRunOptions) => void;
    readonly remove: (key: string, mutate: () => void) => void;
}

/**
 * Lightweight FLIP (First, Last, Invert, Play) animator for keyed lists using
 * the Web Animations API with Material 3 standard easing.
 */
export function createFlipAnimator(durationMs = 240): FlipAnimator {
    const elements = new Map<string, HTMLElement>();

    const shouldAnimate = (): boolean => {
        if (typeof window === "undefined") return false;
        if (typeof window.matchMedia === "function") {
            return !window.matchMedia(REDUCED_MOTION_QUERY).matches;
        }
        return true;
    };

    const register = (key: string, el: HTMLElement | undefined): void => {
        if (el) {
            elements.set(key, el);
        } else {
            elements.delete(key);
        }
    };

    const unregister = (key: string): void => {
        elements.delete(key);
    };

    const run = (mutate: () => void, opts?: FlipRunOptions): void => {
        const animate = shouldAnimate();
        const scrollToNew = opts?.scrollToNew === true;

        if (!animate && !scrollToNew) {
            mutate();
            return;
        }

        const prevRects = new Map<string, DOMRect>();
        for (const [key, el] of elements) {
            if (!el.isConnected) {
                elements.delete(key);
                continue;
            }
            prevRects.set(key, el.getBoundingClientRect());
        }

        mutate();

        if (typeof requestAnimationFrame !== "function") {
            return;
        }

        requestAnimationFrame(() => {
            let newestEl: HTMLElement | undefined;
            for (const [key, el] of elements) {
                if (!el.isConnected) {
                    elements.delete(key);
                    continue;
                }

                const prev = prevRects.get(key);
                if (!prev) {
                    newestEl = el;
                    if (animate && typeof el.animate === "function") {
                        el.animate(
                            [
                                {
                                    opacity: 0,
                                    transform:
                                        "translate3d(0, -8px, 0) scale(0.98)",
                                },
                                {
                                    opacity: 1,
                                    transform: "translate3d(0, 0, 0) scale(1)",
                                },
                            ],
                            {
                                duration: durationMs,
                                easing: "cubic-bezier(0.2, 0, 0, 1)",
                            },
                        );
                    }
                    continue;
                }

                if (!animate || typeof el.animate !== "function") continue;
                const next = el.getBoundingClientRect();
                const dx = prev.left - next.left;
                const dy = prev.top - next.top;
                if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;

                el.animate(
                    [
                        { transform: `translate3d(${dx}px, ${dy}px, 0)` },
                        { transform: "translate3d(0, 0, 0)" },
                    ],
                    {
                        duration: durationMs,
                        easing: "cubic-bezier(0.2, 0, 0, 1)",
                    },
                );
            }

            if (
                scrollToNew &&
                newestEl &&
                typeof newestEl.scrollIntoView === "function"
            ) {
                const rect = newestEl.getBoundingClientRect();
                const viewportH =
                    window.innerHeight || document.documentElement.clientHeight;
                const inView = rect.top >= 0 && rect.bottom <= viewportH;
                if (!inView) {
                    newestEl.scrollIntoView({
                        behavior: animate ? "smooth" : "auto",
                        block: "nearest",
                    });
                }
            }
        });
    };

    const remove = (key: string, mutate: () => void): void => {
        const el = elements.get(key);
        if (
            !shouldAnimate() ||
            !el ||
            !el.isConnected ||
            typeof el.animate !== "function"
        ) {
            run(mutate);
            return;
        }

        el.style.pointerEvents = "none";
        const anim = el.animate(
            [
                {
                    opacity: 1,
                    transform: "translate3d(0, 0, 0) scale(1)",
                },
                {
                    opacity: 0,
                    transform: "translate3d(0, -6px, 0) scale(0.97)",
                },
            ],
            {
                duration: Math.round(durationMs * 0.7),
                easing: "cubic-bezier(0.3, 0, 0.8, 0.15)",
                fill: "forwards",
            },
        );
        void anim.finished.then(
            () => {
                run(mutate);
            },
            () => {
                run(mutate);
            },
        );
    };

    return { register, unregister, run, remove };
}
