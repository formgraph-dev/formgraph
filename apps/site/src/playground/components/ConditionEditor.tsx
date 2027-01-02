import { css } from "$css";
import { isPlainObject } from "@formgraph/builder-core";
import { Button } from "@pureform/solid-web/button";
import { ButtonGroup } from "@pureform/solid-web/button-group";
import { Select } from "@pureform/solid-web/select";
import { Text } from "@pureform/solid-web/text";
import { TextArea } from "@pureform/solid-web/text-area";
import { TextField } from "@pureform/solid-web/text-field";
import { GitBranch } from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    Show,
    type Element as SolidElement,
} from "solid-js";

import {
    buildSimpleConditionExpr,
    CONDITION_OPERATORS,
    CONDITION_SLOT_LABELS,
    countActiveConditions,
    getAvailableConditionSlots,
    getRawConditionSlot,
    parseConditionSlot,
    withConditionSlot,
    type ConditionOperator,
    type ConditionSlot,
} from "../conditionHelpers";
import type {
    InspectorContext,
    InspectorSectionRegistration,
} from "../inspectorRegistry";
import {
    arraysShallowEqual,
    buttonGroupFullStyles,
    connectedPosition,
    InspectorSection,
    selectMenuContentStyles,
} from "./InspectorSection";

const stackStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.55rem",
});

const fieldGroupStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.3rem",
});

const mutedLabelStyles = css({
    color: "onSurfaceVariant",
});

const errorTextStyles = css({
    color: "error",
});

const monoTextareaStyles = css({
    fontFamily: "mono",
    fontSize: "0.75rem",
});

const actionRowStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.4rem",
});

type ConditionMode = "none" | "simple" | "boolean" | "expression";

function ConditionEditorBody(props: {
    readonly ctx: InspectorContext;
}): SolidElement {
    const slots = createMemo(() =>
        getAvailableConditionSlots(props.ctx.node()),
    );
    const [activeSlot, setActiveSlot] = createSignal<ConditionSlot>("visible");

    createEffect(
        () => slots(),
        (avail) => {
            if (!avail.includes(activeSlot())) {
                setActiveSlot(avail[0] ?? "visible");
            }
        },
    );

    const parsed = createMemo(() =>
        parseConditionSlot(props.ctx.node(), activeSlot()),
    );

    const [modeOverride, setModeOverride] = createSignal<ConditionMode | null>(
        null,
    );
    const [rulePath, setRulePath] = createSignal("");
    const [ruleOp, setRuleOp] = createSignal<ConditionOperator>("==");
    const [ruleValue, setRuleValue] = createSignal("true");
    const [ruleTypedValue, setRuleTypedValue] = createSignal<{
        readonly present: boolean;
        readonly value: unknown;
    }>({ present: false, value: undefined });
    const [rawJson, setRawJson] = createSignal("");
    const [rawError, setRawError] = createSignal<string | null>(null);
    const [rawDirty, setRawDirty] = createSignal(false);

    const slotSignature = createMemo(() => {
        const raw = getRawConditionSlot(props.ctx.node(), activeSlot());
        return raw === undefined ? "__undefined__" : JSON.stringify(raw);
    });
    const syncKey = createMemo(
        () => `${props.ctx.node().id}\0${activeSlot()}\0${slotSignature()}`,
    );

    let lastSelfCommittedKey: string | null = null;

    createEffect(syncKey, (key) => {
        if (key === lastSelfCommittedKey) {
            lastSelfCommittedKey = null;
            return;
        }
        lastSelfCommittedKey = null;
        const p = parsed();
        setModeOverride(null);
        setRawError(null);
        setRawDirty(false);
        if (p.kind === "simple") {
            setRulePath(p.rule.path);
            setRuleOp(p.rule.operator);
            setRuleValue(p.rule.value);
            setRuleTypedValue({
                present: "typedValue" in p.rule,
                value: p.rule.typedValue,
            });
            setRawJson(
                JSON.stringify(
                    getRawConditionSlot(props.ctx.node(), activeSlot()),
                    null,
                    2,
                ),
            );
        } else if (p.kind === "expression") {
            setRuleTypedValue({ present: false, value: undefined });
            setRawJson(p.rawJson);
        } else if (p.kind === "boolean") {
            setRuleTypedValue({ present: false, value: undefined });
            setRawJson(JSON.stringify(p.value));
        } else {
            setRulePath("");
            setRuleOp("==");
            setRuleValue("true");
            setRuleTypedValue({ present: false, value: undefined });
            setRawJson(
                JSON.stringify(
                    {
                        lang: "json-logic",
                        expr: { "==": [{ var: "/field" }, true] },
                    },
                    null,
                    2,
                ),
            );
        }
    });

    const mode = createMemo<ConditionMode>(
        () => modeOverride() ?? parsed().kind,
    );
    const activeCount = createMemo(() =>
        countActiveConditions(props.ctx.node()),
    );

    const fieldPathItems = createMemo(() =>
        props.ctx.fieldPaths().map((p) => ({ value: p, label: p })),
    );

    const selectedFieldPath = createMemo(() => {
        const p = rulePath().trim();
        return props.ctx.fieldPaths().includes(p) ? p : null;
    });

    const opNeedsValue = createMemo(
        () =>
            CONDITION_OPERATORS.find((o) => o.value === ruleOp())?.needsValue ??
            true,
    );

    const commitSimpleRule = (
        path: string,
        operator: ConditionOperator,
        value: string,
        preserveTypedValue = false,
    ) => {
        setRulePath(path);
        setRuleOp(operator);
        setRuleValue(value);
        const preserved = preserveTypedValue ? ruleTypedValue() : null;
        if (!preserveTypedValue) {
            setRuleTypedValue({ present: false, value: undefined });
        }
        const expr = buildSimpleConditionExpr({
            path,
            operator,
            value,
            ...(preserved?.present ? { typedValue: preserved.value } : {}),
        });
        if (expr) {
            const nextKey = `${props.ctx.node().id}\0${activeSlot()}\0${JSON.stringify(expr)}`;
            lastSelfCommittedKey = nextKey === syncKey() ? null : nextKey;
            props.ctx.onUpdate(
                withConditionSlot(props.ctx.node(), activeSlot(), expr),
            );
            setRawJson(JSON.stringify(expr, null, 2));
            setRawError(null);
            setRawDirty(false);
        }
    };

    const handleModeChange = (next: ConditionMode) => {
        setModeOverride(next);
        setRawError(null);
        setRawDirty(false);
        if (next === "none") {
            props.ctx.onUpdate(
                withConditionSlot(props.ctx.node(), activeSlot(), undefined),
            );
        } else if (next === "boolean") {
            props.ctx.onUpdate(
                withConditionSlot(props.ctx.node(), activeSlot(), true),
            );
        } else if (next === "simple") {
            const fallbackPath =
                rulePath().trim() || props.ctx.fieldPaths()[0] || "";
            if (fallbackPath) {
                commitSimpleRule(fallbackPath, ruleOp(), ruleValue());
            }
        }
    };

    const applyRawJson = () => {
        try {
            const parsedVal: unknown = JSON.parse(rawJson());
            if (
                typeof parsedVal !== "boolean" &&
                !(
                    isPlainObject(parsedVal) &&
                    typeof parsedVal["lang"] === "string" &&
                    "expr" in parsedVal
                )
            ) {
                setRawError(
                    'Condition must be a boolean or an expression object { "lang": "json-logic", "expr": ... }.',
                );
                return;
            }
            setRawError(null);
            setRawDirty(false);
            props.ctx.onUpdate(
                withConditionSlot(props.ctx.node(), activeSlot(), parsedVal),
            );
        } catch (err) {
            setRawError(
                err instanceof Error ? err.message : "Invalid JSON syntax.",
            );
        }
    };

    const resetAllConditions = () => {
        let next = props.ctx.node();
        for (const s of slots()) {
            next = withConditionSlot(next, s, undefined);
        }
        props.ctx.onUpdate(next);
    };

    const slotValue = createMemo(() => [activeSlot()], {
        equals: arraysShallowEqual,
    });
    const modeValue = createMemo(() => [mode()], {
        equals: arraysShallowEqual,
    });
    const boolValue = createMemo(
        () => {
            const p = parsed();
            return [p.kind === "boolean" && !p.value ? "false" : "true"];
        },
        { equals: arraysShallowEqual },
    );

    return (
        <InspectorSection
            title="Conditions & Logic"
            icon={GitBranch}
            summary={activeCount() > 0 ? `${activeCount()} active` : undefined}
            onReset={resetAllConditions}
            resetLabel="Clear all conditions"
        >
            <div class={stackStyles}>
                <Show when={slots().length > 1}>
                    <div class={fieldGroupStyles}>
                        <Text
                            as="span"
                            textStyle="labelSmall"
                            class={mutedLabelStyles}
                        >
                            Condition slot
                        </Text>
                        <ButtonGroup.Root
                            connected
                            selectable="single"
                            size="xsmall"
                            variant="outlined"
                            color="secondary"
                            aria-label="Condition slot"
                            class={buttonGroupFullStyles}
                            value={slotValue()}
                            onValueChange={(ev) => {
                                const next = ev.value[0] as
                                    | ConditionSlot
                                    | undefined;
                                if (next) setActiveSlot(next);
                            }}
                        >
                            {slots().map((slot, idx) => {
                                const hasVal =
                                    getRawConditionSlot(
                                        props.ctx.node(),
                                        slot,
                                    ) !== undefined;
                                return (
                                    <ButtonGroup.Button
                                        value={slot}
                                        position={connectedPosition(
                                            idx,
                                            slots().length,
                                        )}
                                        label={
                                            hasVal
                                                ? `${CONDITION_SLOT_LABELS[slot]} •`
                                                : CONDITION_SLOT_LABELS[slot]
                                        }
                                    />
                                );
                            })}
                        </ButtonGroup.Root>
                    </div>
                </Show>

                <div class={fieldGroupStyles}>
                    <Text
                        as="span"
                        textStyle="labelSmall"
                        class={mutedLabelStyles}
                    >
                        {CONDITION_SLOT_LABELS[activeSlot()]} rule mode
                    </Text>
                    <ButtonGroup.Root
                        connected
                        selectable="single"
                        size="xsmall"
                        variant="outlined"
                        color="secondary"
                        aria-label="Condition mode"
                        class={buttonGroupFullStyles}
                        value={modeValue()}
                        onValueChange={(ev) => {
                            const next = ev.value[0] as
                                | ConditionMode
                                | undefined;
                            if (next) handleModeChange(next);
                        }}
                    >
                        {(
                            [
                                { value: "none", label: "Off" },
                                { value: "simple", label: "Rule" },
                                { value: "boolean", label: "Static" },
                                { value: "expression", label: "Expr" },
                            ] as const
                        ).map((opt, idx) => (
                            <ButtonGroup.Button
                                value={opt.value}
                                position={connectedPosition(idx, 4)}
                                label={opt.label}
                            />
                        ))}
                    </ButtonGroup.Root>
                </div>

                <Show when={mode() === "boolean"}>
                    <ButtonGroup.Root
                        connected
                        selectable="single"
                        size="xsmall"
                        variant="outlined"
                        color="secondary"
                        aria-label="Static boolean value"
                        class={buttonGroupFullStyles}
                        value={boolValue()}
                        onValueChange={(ev) => {
                            const next = ev.value[0];
                            if (next === "true" || next === "false") {
                                props.ctx.onUpdate(
                                    withConditionSlot(
                                        props.ctx.node(),
                                        activeSlot(),
                                        next === "true",
                                    ),
                                );
                            }
                        }}
                    >
                        <ButtonGroup.Button
                            value="true"
                            position="first"
                            label="Always true"
                        />
                        <ButtonGroup.Button
                            value="false"
                            position="last"
                            label="Always false"
                        />
                    </ButtonGroup.Root>
                </Show>

                <Show when={mode() === "simple"}>
                    <Show when={fieldPathItems().length > 0}>
                        <Select
                            variant="outlined"
                            label="Pick field path"
                            items={fieldPathItems()}
                            value={selectedFieldPath()}
                            menuProps={{
                                class: { root: selectMenuContentStyles },
                            }}
                            onValueChange={(d) => {
                                if (d.value) {
                                    commitSimpleRule(
                                        d.value,
                                        ruleOp(),
                                        ruleValue(),
                                        true,
                                    );
                                }
                            }}
                        />
                    </Show>
                    <TextField
                        variant="outlined"
                        label="Field data path"
                        placeholder="/needsShipping"
                        value={rulePath()}
                        onValueChange={(d) =>
                            commitSimpleRule(
                                d.value,
                                ruleOp(),
                                ruleValue(),
                                true,
                            )
                        }
                    />
                    <Select
                        variant="outlined"
                        label="Operator"
                        items={CONDITION_OPERATORS.map((o) => ({
                            value: o.value,
                            label: o.label,
                        }))}
                        value={ruleOp()}
                        menuProps={{
                            class: { root: selectMenuContentStyles },
                        }}
                        onValueChange={(d) => {
                            const next = d.value as ConditionOperator | null;
                            if (next) {
                                commitSimpleRule(
                                    rulePath(),
                                    next,
                                    ruleValue(),
                                    true,
                                );
                            }
                        }}
                    />
                    <Show when={opNeedsValue()}>
                        <TextField
                            variant="outlined"
                            label="Compare value"
                            placeholder="true, 42, or text"
                            value={ruleValue()}
                            onValueChange={(d) =>
                                commitSimpleRule(rulePath(), ruleOp(), d.value)
                            }
                        />
                    </Show>
                </Show>

                <Show when={mode() === "expression"}>
                    <TextArea
                        variant="outlined"
                        autoGrow
                        label="JSON-Logic expression"
                        rows={6}
                        class={{ input: monoTextareaStyles }}
                        value={rawJson()}
                        onValueChange={(d) => {
                            setRawJson(d.value);
                            setRawDirty(true);
                            setRawError(null);
                        }}
                    />
                    <Show when={rawError()}>
                        {(err) => (
                            <Text
                                as="p"
                                textStyle="bodySmall"
                                class={errorTextStyles}
                            >
                                {err()}
                            </Text>
                        )}
                    </Show>
                    <div class={actionRowStyles}>
                        <Button
                            type="button"
                            size="small"
                            variant="filled"
                            label="Apply expression"
                            disabled={!rawDirty()}
                            onClick={applyRawJson}
                        />
                    </div>
                </Show>
            </div>
        </InspectorSection>
    );
}

export const conditionsInspectorSection: InspectorSectionRegistration = {
    id: "builtin-conditions",
    match: () => true,
    order: 30,
    render: (ctx) => <ConditionEditorBody ctx={ctx} />,
};
