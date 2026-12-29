import type { CommandAction, PageFeedbackPayload } from "@pureform-docs/core";
import {
    createDocsHead,
    createDocsLoader,
    DocsLayout,
    DocsPage,
    DocsPageSkeleton,
} from "@pureform-docs/tanstack-router-solid";
import type { JSX } from "@solidjs/web";
import { createFileRoute, notFound } from "@tanstack/solid-router";
import { createMemo, lazy, Loading, Show } from "solid-js";

import { SiteAppBar, SiteBrand } from "../../components/SiteAppBar";
import { docsSource, siteUrl } from "../../docs";

interface MdxMod {
    readonly default: () => JSX.Element;
}

const loadDocsPage = createDocsLoader(docsSource, {
    onNotFound: () => {
        throw notFound();
    },
});

export const Route = createFileRoute("/docs/$")({
    loader: ({ params }) => loadDocsPage({ params }),
    head: ({ loaderData }) =>
        createDocsHead(loaderData?.page, {
            siteTitle: "FormGraph",
            ...(siteUrl ? { baseUrl: siteUrl } : {}),
        }),
    component: DocsCatchAllPage,
});

const commandActions: readonly CommandAction[] = [
    {
        id: "open-builder",
        title: "Open Form Builder",
        description:
            "Design FormGraph forms visually, test live rules, and inspect JSON schemas",
        keywords: [
            "builder",
            "form builder",
            "playground",
            "editor",
            "debugger",
        ],
        onSelect: () => {
            window.location.assign("/builder");
        },
    },
    {
        id: "open-github",
        title: "Open GitHub repository",
        description: "View FormGraph source code and issues on GitHub",
        keywords: ["github", "repo", "source", "issues"],
        onSelect: () => {
            window.open(
                "https://github.com/formgraph-dev/formgraph",
                "_blank",
                "noopener,noreferrer",
            );
        },
    },
    {
        id: "open-llms-txt",
        title: "Open llms.txt",
        description: "Machine-readable documentation index for LLMs",
        keywords: ["llms", "markdown", "ai", "txt"],
        onSelect: () => {
            window.open("/llms.txt", "_blank", "noopener,noreferrer");
        },
    },
    {
        id: "open-rss-feed",
        title: "Open RSS feed",
        description: "Subscribe to documentation updates",
        keywords: ["rss", "atom", "feed", "subscribe"],
        onSelect: () => {
            window.open("/rss.xml", "_blank", "noopener,noreferrer");
        },
    },
];

function handlePageFeedback(payload: PageFeedbackPayload) {
    if (typeof window !== "undefined") {
        window.dispatchEvent(
            new CustomEvent("formgraph-docs:feedback", { detail: payload }),
        );
    }
}

const lazyPages = new Map<string, () => JSX.Element>();

function getLazyPage(
    slugs: readonly string[],
): (() => JSX.Element) | undefined {
    const key = slugs.join("/");
    const cached = lazyPages.get(key);
    if (cached) return cached;

    const page = docsSource.getPage(slugs);
    if (!page) return undefined;

    const Comp = lazy(() => page.load() as Promise<MdxMod>);
    lazyPages.set(key, Comp);
    return Comp;
}

function DocsCatchAllPage() {
    const data = Route.useLoaderData();
    const Content = createMemo(() => {
        const slugs = data()?.slugs;
        return slugs ? getLazyPage(slugs) : undefined;
    });

    return (
        <DocsLayout
            title={<SiteBrand />}
            slots={{
                header: (headerProps) => (
                    <SiteAppBar docsHeader={headerProps} />
                ),
            }}
            commandActions={commandActions}
        >
            <Show when={data()}>
                {(loaded) => (
                    <DocsPage
                        title={loaded().page.data.title}
                        description={loaded().page.data.description}
                        toc={loaded().page.toc}
                        full={loaded().page.data.full}
                        url={loaded().page.url}
                        readingTime={loaded().page.readingTime}
                        editSource={loaded().page.editSource}
                        lastModified={loaded().page.lastModified}
                        onFeedback={handlePageFeedback}
                        llmActions={{
                            markdown: loaded().page.raw,
                        }}
                    >
                        <Loading fallback={<DocsPageSkeleton />}>
                            <Show when={Content()} keyed>
                                {(Comp) => <Comp />}
                            </Show>
                        </Loading>
                    </DocsPage>
                )}
            </Show>
        </DocsLayout>
    );
}
