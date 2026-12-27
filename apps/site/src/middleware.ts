import { createDocsMiddleware } from "@pureform-docs/solid-start";
import type { StartMiddleware } from "@solidjs/vite-plugin";

import { docsSource, searchEngine } from "./docs";

const SITE_URL = import.meta.env.VITE_SITE_URL ?? "https://formgraph.dev";

const docsMiddleware = createDocsMiddleware({
    source: docsSource,
    searchEngine,
    llmsOptions: {
        siteUrl: SITE_URL,
        title: "FormGraph",
        description:
            "Schema-driven, framework-agnostic reactive forms engine with DAG dependency evaluation, 5-layer state, plugins, and adapters for React, Solid, Vue, and Svelte.",
    },
    sitemapOptions: {
        siteUrl: SITE_URL,
    },
    feedOptions: {
        siteUrl: SITE_URL,
        title: "FormGraph",
        description:
            "Schema-driven, framework-agnostic reactive forms engine with DAG dependency evaluation, 5-layer state, plugins, and adapters for React, Solid, Vue, and Svelte.",
    },
});

const middleware: StartMiddleware = async (event, next) => {
    const response = await docsMiddleware(event, next);
    return response ?? next();
};

export default [middleware] satisfies StartMiddleware[];
