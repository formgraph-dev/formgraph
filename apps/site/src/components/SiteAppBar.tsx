import { css } from "$css";
import {
    DocsLayoutHeaderActions,
    type DocsLayoutHeaderSlotProps,
} from "@pureform-docs/solid-web";
import { AppBar } from "@pureform/solid-web/app-bar";
import { Button } from "@pureform/solid-web/button";
import type { JSX } from "@solidjs/web";
import { Link } from "@tanstack/solid-router";
import { Show } from "solid-js";

import { BrandMark } from "./BrandMark";

const appBarStyles = css({
    position: "sticky",
    insetBlockStart: "0",
    zIndex: "raised",
    minHeight: "3.5rem",
    borderStyle: "solid",
    borderWidth: "0",
    borderBlockEndWidth: "1px",
    borderBlockEndColor: "outlineVariant",
});

const contentStyles = css({
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: "1.5rem",
    minWidth: "0",
});

const brandStyles = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "0.5rem",
    color: "onSurface",
    textDecoration: "none",
    whiteSpace: "nowrap",
    fontWeight: "600",
});

const navLinksStyles = css({
    display: { base: "none", md: "flex" },
    alignItems: "center",
    gap: "0.25rem",
});

const navLinkWrapStyles = css({
    display: "inline-flex",
    textDecoration: "none",
});

const trailingStyles = css({
    display: "flex",
    alignItems: "center",
    gap: { base: "0.25rem", md: "0.5rem" },
    flexShrink: "0",
});

export function SiteBrand(): JSX.Element {
    return (
        <span class={brandStyles}>
            <BrandMark size={24} />
            <span>FormGraph</span>
        </span>
    );
}

export interface SiteAppBarProps {
    readonly showNav?: boolean | undefined;
    readonly docsHeader?: DocsLayoutHeaderSlotProps | undefined;
}

export function SiteAppBar(props: SiteAppBarProps): JSX.Element {
    return (
        <AppBar.Root class={props.docsHeader?.classes.header ?? appBarStyles}>
            <Show when={props.docsHeader}>
                {(header) => (
                    <AppBar.Leading class={header().classes.menuTrigger}>
                        {header().menuTrigger}
                    </AppBar.Leading>
                )}
            </Show>
            <AppBar.Content
                class={props.docsHeader?.classes.headerBrand ?? contentStyles}
            >
                <AppBar.Headline>
                    {props.docsHeader ? (
                        props.docsHeader.brand
                    ) : (
                        <Link to="/" class={brandStyles}>
                            <SiteBrand />
                        </Link>
                    )}
                </AppBar.Headline>
                <Show when={props.showNav}>
                    <nav class={navLinksStyles} aria-label="Primary">
                        <Link
                            to="/docs/$"
                            params={{ _splat: "" }}
                            class={navLinkWrapStyles}
                        >
                            <Button variant="text" size="small" label="Docs" />
                        </Link>
                        <Link
                            to="/docs/$"
                            params={{ _splat: "tutorials" }}
                            class={navLinkWrapStyles}
                        >
                            <Button
                                variant="text"
                                size="small"
                                label="Tutorials"
                            />
                        </Link>
                        <Link
                            to="/docs/$"
                            params={{ _splat: "reference" }}
                            class={navLinkWrapStyles}
                        >
                            <Button
                                variant="text"
                                size="small"
                                label="Reference"
                            />
                        </Link>
                        <Link to="/playground" class={navLinkWrapStyles}>
                            <Button
                                variant="text"
                                size="small"
                                label="Playground"
                            />
                        </Link>
                        <a href="/llms.txt" class={navLinkWrapStyles}>
                            <Button
                                variant="text"
                                size="small"
                                label="llms.txt"
                            />
                        </a>
                    </nav>
                </Show>
            </AppBar.Content>
            <AppBar.Trailing
                class={
                    props.docsHeader?.classes.headerActions ?? trailingStyles
                }
            >
                {props.docsHeader ? (
                    props.docsHeader.actions
                ) : (
                    <DocsLayoutHeaderActions />
                )}
            </AppBar.Trailing>
        </AppBar.Root>
    );
}
