import { css } from "$css";
import { isWizardStepNode } from "@formgraph/builder-core";
import { ButtonGroup } from "@pureform/solid-web/button-group";
import { Text } from "@pureform/solid-web/text";
import { Layers, Table2 } from "lucide";
import { createMemo, Show, type Element as SolidElement } from "solid-js";

import {
    getArrayDisplayVariant,
    getArrayDraftRowsMode,
    withArrayDraftRowsMode,
    type ArrayDraftRowsMode,
} from "./builderModel";
import type { BuilderPlugin } from "./builderPlugin";
import {
    arraysShallowEqual,
    buttonGroupFullStyles,
    connectedPosition,
    InspectorSection,
} from "./components/InspectorSection";
import type {
    InspectorContext,
    InspectorSectionRegistration,
} from "./inspectorRegistry";
import {
    FIRST_PARTY_PLUGIN_MATCHERS,
    withWizardStepFlag,
} from "./pluginHelpers";

const hintStyles = css({
    color: "onSurfaceVariant",
});

function WizardGroupSectionBody(props: {
    readonly ctx: InspectorContext;
}): SolidElement {
    const isStep = createMemo(() => isWizardStepNode(props.ctx.node()));
    const value = createMemo(() => (isStep() ? ["step"] : ["group"]), {
        equals: arraysShallowEqual,
    });

    return (
        <InspectorSection
            title="Wizard step"
            icon={Layers}
            summary={isStep() ? "Step" : undefined}
            onReset={() =>
                props.ctx.onUpdate(withWizardStepFlag(props.ctx.node(), false))
            }
            resetLabel="Disable wizard step"
        >
            <ButtonGroup.Root
                connected
                selectable="single"
                size="xsmall"
                variant="outlined"
                color="secondary"
                aria-label="Wizard step mode"
                class={buttonGroupFullStyles}
                value={value()}
                onValueChange={(ev) => {
                    const next = ev.value[0];
                    if (next === "step" || next === "group") {
                        props.ctx.onUpdate(
                            withWizardStepFlag(
                                props.ctx.node(),
                                next === "step",
                            ),
                        );
                    }
                }}
            >
                <ButtonGroup.Button
                    value="group"
                    position="first"
                    label="Standard group"
                />
                <ButtonGroup.Button
                    value="step"
                    position="last"
                    label="Wizard step"
                />
            </ButtonGroup.Root>
            <Text as="p" textStyle="bodySmall" class={hintStyles}>
                Uses the <code>wizard@1</code> plugin to render this group as a
                multi-step page.
            </Text>
        </InspectorSection>
    );
}

const DRAFT_ROW_MODES: readonly {
    readonly value: ArrayDraftRowsMode;
    readonly label: string;
}[] = [
    { value: "inline", label: "Inline" },
    { value: "dialog", label: "Dialog" },
    { value: "sidesheet", label: "Side sheet" },
];

function DraftRowsArraySectionBody(props: {
    readonly ctx: InspectorContext;
}): SolidElement {
    const displayVariant = createMemo(() =>
        getArrayDisplayVariant(props.ctx.node()),
    );
    const mode = createMemo(() => getArrayDraftRowsMode(props.ctx.node()));
    const value = createMemo(() => [mode()], { equals: arraysShallowEqual });

    return (
        <Show when={displayVariant() === "table" || mode() !== "inline"}>
            <InspectorSection
                title="Draft row editor"
                icon={Table2}
                summary={mode() !== "inline" ? mode() : undefined}
                onReset={() =>
                    props.ctx.onUpdate(
                        withArrayDraftRowsMode(props.ctx.node(), "inline"),
                    )
                }
                resetLabel="Reset to inline editing"
            >
                <ButtonGroup.Root
                    connected
                    selectable="single"
                    size="xsmall"
                    variant="outlined"
                    color="secondary"
                    aria-label="Draft row editor surface"
                    class={buttonGroupFullStyles}
                    value={value()}
                    onValueChange={(ev) => {
                        const next = ev.value[0];
                        if (
                            next === "inline" ||
                            next === "dialog" ||
                            next === "sidesheet"
                        ) {
                            props.ctx.onUpdate(
                                withArrayDraftRowsMode(props.ctx.node(), next),
                            );
                        }
                    }}
                >
                    {DRAFT_ROW_MODES.map((m, idx) => (
                        <ButtonGroup.Button
                            value={m.value}
                            position={connectedPosition(
                                idx,
                                DRAFT_ROW_MODES.length,
                            )}
                            label={m.label}
                        />
                    ))}
                </ButtonGroup.Root>
                <Text as="p" textStyle="bodySmall" class={hintStyles}>
                    Uses the <code>draft-rows@1</code> plugin to edit table rows
                    in a modal dialog or side sheet.
                </Text>
            </InspectorSection>
        </Show>
    );
}

export const wizardGroupSection: InspectorSectionRegistration = {
    id: "plugin-wizard-step",
    match: FIRST_PARTY_PLUGIN_MATCHERS.wizardStep,
    order: 20,
    render: (ctx) => <WizardGroupSectionBody ctx={ctx} />,
};

export const draftRowsArraySection: InspectorSectionRegistration = {
    id: "plugin-draft-rows",
    match: FIRST_PARTY_PLUGIN_MATCHERS.draftRows,
    order: 20,
    render: (ctx) => <DraftRowsArraySectionBody ctx={ctx} />,
};

export const FIRST_PARTY_PLUGIN_SECTIONS: readonly InspectorSectionRegistration[] =
    [wizardGroupSection, draftRowsArraySection];

export const wizardBuilderPlugin: BuilderPlugin = {
    id: "wizard@1",
    sections: [wizardGroupSection],
};

export const draftRowsBuilderPlugin: BuilderPlugin = {
    id: "draft-rows@1",
    sections: [draftRowsArraySection],
};

export const FIRST_PARTY_BUILDER_PLUGINS: readonly BuilderPlugin[] = [
    wizardBuilderPlugin,
    draftRowsBuilderPlugin,
];
