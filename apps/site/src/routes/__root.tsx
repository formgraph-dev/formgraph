import { css } from "$css";
import { createTanStackRouterAdapter } from "@pureform-docs/solid-start/tanstack-router";
import { DocsProvider } from "@pureform-docs/solid-web";
import {
    createRootRoute,
    HeadContent,
    Link,
    Outlet,
} from "@tanstack/solid-router";

import { docsTree, searchClient, siteUrl } from "../docs";

const adapter = createTanStackRouterAdapter();

const notFoundStyles = css({
    maxWidth: "40rem",
    marginInline: "auto",
    paddingBlock: "4rem",
    paddingInline: "1.5rem",
});

const backLinkStyles = css({
    display: "inline-block",
    marginTop: "1rem",
    paddingBlock: "0.5rem",
    paddingInline: "1rem",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    borderRadius: "0.5rem",
    textDecoration: "none",
    color: "onSurface",
});

function RootComponent() {
    return (
        <>
            <HeadContent />
            <DocsProvider
                adapter={adapter}
                tree={docsTree}
                siteUrl={siteUrl}
                searchClient={searchClient}
            >
                <Outlet />
            </DocsProvider>
        </>
    );
}

export const Route = createRootRoute({
    head: () => ({
        meta: [{ title: "FormGraph" }],
        links: [{ rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }],
    }),
    component: RootComponent,
    notFoundComponent: () => (
        <main class={notFoundStyles}>
            <h1>Page Not Found</h1>
            <p>The page you requested could not be found.</p>
            <Link to="/docs/$" params={{ _splat: "" }} class={backLinkStyles}>
                Back to Documentation
            </Link>
        </main>
    ),
});
