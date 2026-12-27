import type { RouterHistory } from "@tanstack/solid-router";
import { createRouter } from "@tanstack/solid-router";

import { routeTree } from "./routeTree.gen";

export function createAppRouter(history?: RouterHistory) {
    return createRouter({
        routeTree,
        history,
        defaultPreload: "intent",
        defaultPendingComponent: () => <main>Loading…</main>,
        disableGlobalCatchBoundary: true,
    });
}

declare module "@tanstack/solid-router" {
    interface Register {
        router: ReturnType<typeof createAppRouter>;
    }
}
