import { css } from "$css";
import { SearchDialog } from "@pureform-docs/solid-web";
import { Button } from "@pureform/solid-web/button";
import { Card } from "@pureform/solid-web/card";
import { Text } from "@pureform/solid-web/text";
import { createFileRoute, Link } from "@tanstack/solid-router";

import { SiteAppBar } from "../components/SiteAppBar";

const containerStyles = css({
    maxWidth: "56rem",
    marginInline: "auto",
    paddingBlock: "3rem",
    paddingInline: "1.5rem",
    display: "flex",
    flexDirection: "column",
    gap: "1.5rem",
});

const cardBodyStyles = css({
    padding: "1.5rem",
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
});

const linkResetStyles = css({
    textDecoration: "none",
    display: "inline-flex",
});

export const Route = createFileRoute("/playground")({
    head: () => ({
        meta: [{ title: "Playground — FormGraph" }],
    }),
    component: PlaygroundPage,
});

function PlaygroundPage() {
    return (
        <>
            <SiteAppBar showNav />
            <SearchDialog />
            <main class={containerStyles}>
                <Text as="h1" textStyle="headlineLarge">
                    FormGraph Playground
                </Text>
                <Card.Root variant="outlined">
                    <div class={cardBodyStyles}>
                        <Text as="p" textStyle="bodyLarge">
                            The interactive schema editor, live Solid + Pureform
                            preview, submissions inspector, custom data source
                            provisioning, and visual debugger are landing in
                            Phase 20b.
                        </Text>
                        <div>
                            <Link
                                to="/docs/$"
                                params={{ _splat: "tutorials/getting-started" }}
                                class={linkResetStyles}
                            >
                                <Button
                                    variant="filled"
                                    label="Read Getting Started"
                                />
                            </Link>
                        </div>
                    </div>
                </Card.Root>
            </main>
        </>
    );
}
