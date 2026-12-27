import { css } from "$css";
import { SearchDialog } from "@pureform-docs/solid-web";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { Card } from "@pureform/solid-web/card";
import { Separator } from "@pureform/solid-web/separator";
import { Text } from "@pureform/solid-web/text";
import { createFileRoute, Link } from "@tanstack/solid-router";
import {
    ArrowRight,
    Bug,
    Cpu,
    GitBranch,
    Globe,
    type IconNode,
    Layers,
    ShieldCheck,
} from "lucide";
import { For } from "solid-js";

import { BrandMark } from "../components/BrandMark";
import { SiteAppBar } from "../components/SiteAppBar";

interface FeatureItem {
    readonly title: string;
    readonly description: string;
    readonly packageName: string;
    readonly splat: string;
    readonly icon: IconNode;
}

const FEATURES: readonly FeatureItem[] = [
    {
        title: "Reactive DAG dependency graph",
        description:
            "Topological rule evaluation with Tarjan cycle detection keeps 1,000-field forms under 1 ms p95 per keystroke.",
        packageName: "@formgraph/engine",
        splat: "explanation/state-layers-and-dag",
        icon: GitBranch,
    },
    {
        title: "5-layer immutable state",
        description:
            "Separate defaults, loaded server data, user edits, computed overrides, and submission baselines for exact dirty tracking and undo/redo.",
        packageName: "@formgraph/engine",
        splat: "reference/engine-api",
        icon: Layers,
    },
    {
        title: "React, Solid, Vue, and Svelte",
        description:
            "Headless framework bindings plus accessible web reference renderers and ranked renderer registries.",
        packageName: "@formgraph/{react,solid,vue,svelte}",
        splat: "how-to/custom-renderers",
        icon: Cpu,
    },
    {
        title: "Untrusted schema hardening",
        description:
            "Null-prototype state layers, host allow-list policies, regex safety bounds, and deterministic migration pipelines.",
        packageName: "@formgraph/schema",
        splat: "explanation/security-and-trust-boundaries",
        icon: ShieldCheck,
    },
    {
        title: "Plugins, wizards, and i18n",
        description:
            "Built-in history, drafts, multi-step wizards, asset uploads, and ICU MessageFormat localization.",
        packageName: "@formgraph/engine",
        splat: "reference/plugins",
        icon: Globe,
    },
    {
        title: "Visual devtools and privacy redaction",
        description:
            "Inspect state layers, DAG causes, event timelines, and redacted sensitive values with zero overhead when disabled.",
        packageName: "@formgraph/devtools",
        splat: "how-to/debug-with-devtools",
        icon: Bug,
    },
];

const mainStyles = css({
    maxWidth: "72rem",
    marginInline: "auto",
    paddingBlock: { base: "3rem", md: "5rem" },
    paddingInline: "1.5rem",
    display: "flex",
    flexDirection: "column",
    gap: "3.5rem",
});

const heroStyles = css({
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: "1.25rem",
    maxWidth: "46rem",
});

const badgeStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.5rem",
    paddingBlock: "0.25rem",
    paddingInline: "0.75rem",
    borderRadius: "9999px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "outlineVariant",
    fontSize: "0.875rem",
    color: "onSurfaceVariant",
});

const ctaRowStyles = css({
    display: "flex",
    flexWrap: "wrap",
    gap: "0.75rem",
    marginTop: "0.5rem",
});

const linkResetStyles = css({
    textDecoration: "none",
    display: "inline-flex",
});

const gridStyles = css({
    display: "grid",
    gridTemplateColumns: {
        base: "1fr",
        md: "repeat(2, minmax(0, 1fr))",
        lg: "repeat(3, minmax(0, 1fr))",
    },
    gap: "1.25rem",
});

const cardInnerStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
    padding: "1.25rem",
    height: "100%",
});

const cardHeaderStyles = css({
    display: "flex",
    alignItems: "center",
    gap: "0.625rem",
});

const pkgStyles = css({
    fontFamily: "mono",
    fontSize: "0.75rem",
    color: "onSurfaceVariant",
    marginTop: "auto",
});

const footerStyles = css({
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "1rem",
    paddingBlock: "1.5rem",
    color: "onSurfaceVariant",
    fontSize: "0.875rem",
});

export const Route = createFileRoute("/")({
    head: () => ({
        meta: [
            { title: "FormGraph — Schema-Driven Reactive Forms Engine" },
            {
                name: "description",
                content:
                    "Schema-driven, framework-agnostic reactive forms engine with DAG dependency evaluation, 5-layer state, plugins, and adapters for React, Solid, Vue, and Svelte.",
            },
        ],
    }),
    component: HomePage,
});

function HomePage() {
    return (
        <>
            <SiteAppBar showNav />
            <SearchDialog />
            <main class={mainStyles}>
                <section class={heroStyles}>
                    <div class={badgeStyles}>
                        <BrandMark size={18} />
                        <span>
                            schemaVersion 1.0 · React · Solid · Vue · Svelte
                        </span>
                    </div>
                    <Text as="h1" textStyle="displaySmall">
                        Schema-driven reactive forms, built on a dependency
                        graph.
                    </Text>
                    <Text as="p" textStyle="bodyLarge">
                        FormGraph compiles JSON or typed TypeScript form schemas
                        into a framework-agnostic reactive engine with 5-layer
                        state, topological DAG evaluation, async validation,
                        plugins, and first-class adapters for React, Solid, Vue,
                        and Svelte.
                    </Text>
                    <div class={ctaRowStyles}>
                        <Link
                            to="/docs/$"
                            params={{ _splat: "tutorials/getting-started" }}
                            class={linkResetStyles}
                        >
                            <Button
                                variant="filled"
                                label="Get Started"
                                icon={
                                    <LucideIcon icon={ArrowRight} size={16} />
                                }
                            />
                        </Link>
                        <Link to="/playground" class={linkResetStyles}>
                            <Button
                                variant="outlined"
                                label="Open Playground"
                            />
                        </Link>
                        <Link
                            to="/docs/$"
                            params={{ _splat: "" }}
                            class={linkResetStyles}
                        >
                            <Button variant="text" label="Browse Docs" />
                        </Link>
                    </div>
                </section>

                <Separator />

                <section aria-label="Core capabilities" class={gridStyles}>
                    <For each={FEATURES}>
                        {(feature) => (
                            <Link
                                to="/docs/$"
                                params={{ _splat: feature.splat }}
                                class={linkResetStyles}
                            >
                                <Card.Root variant="outlined">
                                    <div class={cardInnerStyles}>
                                        <div class={cardHeaderStyles}>
                                            <LucideIcon
                                                icon={feature.icon}
                                                size={20}
                                            />
                                            <Text
                                                as="h2"
                                                textStyle="titleMedium"
                                            >
                                                {feature.title}
                                            </Text>
                                        </div>
                                        <Text as="p" textStyle="bodyMedium">
                                            {feature.description}
                                        </Text>
                                        <span class={pkgStyles}>
                                            {feature.packageName}
                                        </span>
                                    </div>
                                </Card.Root>
                            </Link>
                        )}
                    </For>
                </section>

                <Separator />

                <footer class={footerStyles}>
                    <span>MIT Licensed · FormGraph</span>
                    <div class={ctaRowStyles}>
                        <Link
                            to="/docs/$"
                            params={{ _splat: "reference/packages" }}
                            class={linkResetStyles}
                        >
                            <Button
                                variant="text"
                                size="small"
                                label="Packages"
                            />
                        </Link>
                        <a href="/llms.txt" class={linkResetStyles}>
                            <Button
                                variant="text"
                                size="small"
                                label="llms.txt"
                            />
                        </a>
                        <a
                            href="https://github.com/formgraph-dev/formgraph"
                            target="_blank"
                            rel="noopener noreferrer"
                            class={linkResetStyles}
                        >
                            <Button
                                variant="text"
                                size="small"
                                label="GitHub"
                            />
                        </a>
                    </div>
                </footer>
            </main>
        </>
    );
}
