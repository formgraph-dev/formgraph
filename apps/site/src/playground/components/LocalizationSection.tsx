import { css } from "$css";
import { Switch } from "@pureform/solid-web/switch";
import { Text } from "@pureform/solid-web/text";
import { TextField } from "@pureform/solid-web/text-field";
import { Globe } from "lucide";
import { createMemo, Show, type Element as SolidElement } from "solid-js";

import {
    readLocalizableProp,
    withLocalizableProp,
    type LocalizableProp,
} from "../formSettingsHelpers";
import type {
    InspectorContext,
    InspectorSectionRegistration,
} from "../inspectorRegistry";
import { InspectorSection } from "./InspectorSection";

const stackStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.55rem",
});

const toggleRowStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
});

function LocalizedPropRow(props: {
    readonly ctx: InspectorContext;
    readonly prop: LocalizableProp;
    readonly title: string;
}): SolidElement {
    const val = createMemo(() =>
        readLocalizableProp(props.ctx.node(), props.prop),
    );

    return (
        <div class={stackStyles}>
            <div class={toggleRowStyles}>
                <Text as="span" textStyle="labelMedium">
                    Localize {props.title}
                </Text>
                <Switch
                    aria-label={`Localize ${props.title}`}
                    checked={val().isLocalized}
                    onCheckedChange={(d) => {
                        if (d.checked) {
                            props.ctx.onUpdate(
                                withLocalizableProp(
                                    props.ctx.node(),
                                    props.prop,
                                    {
                                        localized: true,
                                        key:
                                            val().key ||
                                            `${props.ctx.node().id}.${props.prop}`,
                                        defaultText: val().text,
                                    },
                                ),
                            );
                        } else {
                            props.ctx.onUpdate(
                                withLocalizableProp(
                                    props.ctx.node(),
                                    props.prop,
                                    {
                                        localized: false,
                                        text: val().defaultText,
                                    },
                                ),
                            );
                        }
                    }}
                />
            </div>
            <Show when={val().isLocalized}>
                <TextField
                    variant="outlined"
                    label={`${props.title} i18n key`}
                    value={val().key}
                    onValueChange={(d) =>
                        props.ctx.onUpdate(
                            withLocalizableProp(props.ctx.node(), props.prop, {
                                localized: true,
                                key: d.value,
                                defaultText: val().defaultText,
                            }),
                        )
                    }
                />
                <TextField
                    variant="outlined"
                    label={`${props.title} fallback text`}
                    value={val().defaultText}
                    onValueChange={(d) =>
                        props.ctx.onUpdate(
                            withLocalizableProp(props.ctx.node(), props.prop, {
                                localized: true,
                                key: val().key,
                                defaultText: d.value,
                            }),
                        )
                    }
                />
            </Show>
        </div>
    );
}

function NodeLocalizationSectionBody(props: {
    readonly ctx: InspectorContext;
}): SolidElement {
    const labelVal = createMemo(() =>
        readLocalizableProp(props.ctx.node(), "label"),
    );
    const descVal = createMemo(() =>
        readLocalizableProp(props.ctx.node(), "description"),
    );
    const localizedCount = createMemo(
        () =>
            (labelVal().isLocalized ? 1 : 0) + (descVal().isLocalized ? 1 : 0),
    );

    return (
        <InspectorSection
            title="Localization (i18n)"
            icon={Globe}
            summary={
                localizedCount() > 0 ? `${localizedCount()} keys` : undefined
            }
        >
            <div class={stackStyles}>
                <LocalizedPropRow ctx={props.ctx} prop="label" title="Label" />
                <LocalizedPropRow
                    ctx={props.ctx}
                    prop="description"
                    title="Description"
                />
            </div>
        </InspectorSection>
    );
}

export const localizationInspectorSection: InspectorSectionRegistration = {
    id: "builtin-localization",
    match: () => true,
    order: 55,
    render: (ctx) => <NodeLocalizationSectionBody ctx={ctx} />,
};
