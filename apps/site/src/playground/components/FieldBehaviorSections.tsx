import { css } from "$css";
import { isPlainObject } from "@formgraph/builder-core";
import type {
    CoreEffectAction,
    CoreSeverity,
    EffectEvent,
    ValidationTrigger,
} from "@formgraph/schema";
import { LucideIcon } from "@pureform/icons-lucide/solid";
import { Button } from "@pureform/solid-web/button";
import { Card } from "@pureform/solid-web/card";
import { IconButton } from "@pureform/solid-web/icon-button";
import { NumberField } from "@pureform/solid-web/number-field";
import { Select } from "@pureform/solid-web/select";
import { Switch } from "@pureform/solid-web/switch";
import { Text } from "@pureform/solid-web/text";
import { TextArea } from "@pureform/solid-web/text-area";
import { TextField } from "@pureform/solid-web/text-field";
import { Calculator, Plus, ShieldCheck, Sparkles, Trash2, Zap } from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    For,
    Show,
    type Element as SolidElement,
} from "solid-js";

import { createKeyedDraft } from "../draftState";
import {
    COMMON_VALIDATION_TYPES,
    isFieldNode,
    readAsyncValidations,
    readComputed,
    readDefaultValue,
    readEffects,
    readValidations,
    withAsyncValidations,
    withComputed,
    withDefaultValue,
    withEffects,
    withValidations,
    type EditableAsyncValidationRule,
    type EditableEffect,
    type EditableValidationRule,
} from "../fieldBehaviorHelpers";
import type {
    InspectorContext,
    InspectorSectionRegistration,
} from "../inspectorRegistry";
import { InspectorSection, selectMenuContentStyles } from "./InspectorSection";

const stackStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.55rem",
});

const cardBodyStyles = css({
    display: "flex",
    flexDirection: "column",
    gap: "0.45rem",
    padding: "0.65rem",
});

const cardHeaderStyles = css({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.35rem",
});

const actionRowStyles = css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.4rem",
});

const monoTextareaStyles = css({
    fontFamily: "mono",
    fontSize: "0.75rem",
});

const errorTextStyles = css({
    color: "error",
});

const mutedTextStyles = css({
    color: "onSurfaceVariant",
});

const SEVERITY_ITEMS = [
    { value: "error", label: "Error" },
    { value: "warning", label: "Warning" },
    { value: "info", label: "Info" },
];

const TRIGGER_ITEMS = [
    { value: "change", label: "On change" },
    { value: "blur", label: "On blur" },
    { value: "submit", label: "On submit" },
];

const EFFECT_EVENT_ITEMS = [
    { value: "change", label: "On change" },
    { value: "blur", label: "On blur" },
];

const EFFECT_ACTION_ITEMS = [
    { value: "clear", label: "Clear target" },
    { value: "set", label: "Set value" },
    { value: "reset", label: "Reset to default" },
    { value: "revert", label: "Revert to initial" },
    { value: "validate", label: "Trigger validation" },
];

function JsonDraftField(props: {
    readonly label: string;
    readonly savedValue: string;
    readonly strictJson?: boolean;
    readonly onCommit: (raw: string) => void;
}): SolidElement {
    const [draft, setDraft] = createSignal(props.savedValue);
    const [err, setErr] = createSignal<string | null>(null);

    createEffect(
        () => props.savedValue,
        (next) => {
            setDraft(next);
            setErr(null);
        },
    );

    return (
        <TextArea
            variant="outlined"
            autoGrow
            rows={1}
            class={{ input: monoTextareaStyles }}
            label={props.label}
            value={draft()}
            invalid={Boolean(err())}
            error={err() ?? undefined}
            onValueChange={(d) => {
                setDraft(d.value);
                if (err()) setErr(null);
            }}
            onBlur={() => {
                const current = draft();
                if (current === props.savedValue) {
                    setErr(null);
                    return;
                }
                if (props.strictJson) {
                    const trimmed = current.trim();
                    if (trimmed) {
                        try {
                            JSON.parse(trimmed);
                        } catch (e) {
                            setErr(
                                e instanceof Error
                                    ? e.message
                                    : "Invalid JSON literal or expression.",
                            );
                            return;
                        }
                    }
                }
                setErr(null);
                props.onCommit(current);
            }}
        />
    );
}

// ── Default Value Section ────────────────────────────────────────────────────

function DefaultValueSectionBody(props: {
    readonly ctx: InspectorContext;
}): SolidElement {
    const info = createMemo(() => readDefaultValue(props.ctx.node()));
    const {
        value: raw,
        setValue: setRaw,
        dirty,
        setDirty,
        error: err,
        setError: setErr,
    } = createKeyedDraft(
        () => `${props.ctx.node().id}\0${info().rawJson}`,
        () => info().rawJson,
    );

    const apply = () => {
        const trimmed = raw().trim();
        if (!trimmed) {
            props.ctx.onUpdate(withDefaultValue(props.ctx.node(), undefined));
            setDirty(false);
            setErr(null);
            return;
        }
        try {
            const parsed: unknown = JSON.parse(trimmed);
            props.ctx.onUpdate(withDefaultValue(props.ctx.node(), parsed));
            setDirty(false);
            setErr(null);
        } catch (e) {
            setErr(e instanceof Error ? e.message : "Invalid JSON literal.");
        }
    };

    return (
        <InspectorSection
            title="Default Value"
            icon={Sparkles}
            summary={info().defined ? "Set" : undefined}
            onReset={() =>
                props.ctx.onUpdate(
                    withDefaultValue(props.ctx.node(), undefined),
                )
            }
            resetLabel="Clear default value"
        >
            <div class={stackStyles}>
                <TextArea
                    variant="outlined"
                    autoGrow
                    label="JSON literal or expression"
                    rows={3}
                    class={{ input: monoTextareaStyles }}
                    value={raw()}
                    onValueChange={(d) => {
                        setRaw(d.value);
                        setDirty(true);
                        setErr(null);
                    }}
                />
                <Show when={err()}>
                    {(msg) => (
                        <Text
                            as="p"
                            textStyle="bodySmall"
                            class={errorTextStyles}
                        >
                            {msg()}
                        </Text>
                    )}
                </Show>
                <div class={actionRowStyles}>
                    <Button
                        type="button"
                        size="small"
                        variant="filled"
                        label="Apply default"
                        disabled={!dirty()}
                        onClick={apply}
                    />
                </div>
            </div>
        </InspectorSection>
    );
}

// ── Validations (Sync + Async) Section ───────────────────────────────────────

function ValidationsSectionBody(props: {
    readonly ctx: InspectorContext;
}): SolidElement {
    const syncRules = createMemo(() => readValidations(props.ctx.node()));
    const asyncRules = createMemo(() => readAsyncValidations(props.ctx.node()));
    const totalCount = createMemo(
        () => syncRules().length + asyncRules().length,
    );

    const updateSync = (
        index: number,
        patch: Partial<EditableValidationRule>,
    ) => {
        const next = syncRules().map((r, i) =>
            i === index ? { ...r, ...patch } : r,
        );
        props.ctx.onUpdate(withValidations(props.ctx.node(), next));
    };

    const removeSync = (index: number) => {
        const next = syncRules().filter((_, i) => i !== index);
        props.ctx.onUpdate(withValidations(props.ctx.node(), next));
    };

    const addSync = () => {
        const next: EditableValidationRule[] = [
            ...syncRules(),
            { type: "min-length", value: 3, message: "" },
        ];
        props.ctx.onUpdate(withValidations(props.ctx.node(), next));
    };

    const updateAsync = (
        index: number,
        patch: Partial<EditableAsyncValidationRule>,
    ) => {
        const next = asyncRules().map((r, i) =>
            i === index ? { ...r, ...patch } : r,
        );
        props.ctx.onUpdate(withAsyncValidations(props.ctx.node(), next));
    };

    const removeAsync = (index: number) => {
        const next = asyncRules().filter((_, i) => i !== index);
        props.ctx.onUpdate(withAsyncValidations(props.ctx.node(), next));
    };

    const addAsync = () => {
        const next: EditableAsyncValidationRule[] = [
            ...asyncRules(),
            { sourceId: "validateField", debounceMs: 300, trigger: "blur" },
        ];
        props.ctx.onUpdate(withAsyncValidations(props.ctx.node(), next));
    };

    return (
        <InspectorSection
            title="Validations"
            icon={ShieldCheck}
            summary={totalCount() > 0 ? `${totalCount()} rules` : undefined}
            onReset={() => {
                let next = withValidations(props.ctx.node(), []);
                next = withAsyncValidations(next, []);
                props.ctx.onUpdate(next);
            }}
            resetLabel="Clear all validations"
        >
            <div class={stackStyles}>
                <For each={syncRules()} keyed={false}>
                    {(rule, index) => (
                        <Card variant="outlined">
                            <div class={cardBodyStyles}>
                                <div class={cardHeaderStyles}>
                                    <Text as="span" textStyle="labelMedium">
                                        Sync rule #{index + 1}
                                    </Text>
                                    <IconButton
                                        type="button"
                                        size="small"
                                        variant="standard"
                                        color="error"
                                        aria-label="Remove validation rule"
                                        icon={
                                            <LucideIcon
                                                icon={Trash2}
                                                size={14}
                                            />
                                        }
                                        onClick={() => removeSync(index)}
                                    />
                                </div>
                                <Select
                                    variant="outlined"
                                    label="Rule type"
                                    items={COMMON_VALIDATION_TYPES.map((t) => ({
                                        value: t,
                                        label: t,
                                    }))}
                                    value={
                                        COMMON_VALIDATION_TYPES.includes(
                                            rule()
                                                .type as (typeof COMMON_VALIDATION_TYPES)[number],
                                        )
                                            ? rule().type
                                            : null
                                    }
                                    menuProps={{
                                        class: {
                                            root: selectMenuContentStyles,
                                        },
                                    }}
                                    onValueChange={(d) => {
                                        if (d.value) {
                                            updateSync(index, {
                                                type: d.value,
                                            });
                                        }
                                    }}
                                />
                                <JsonDraftField
                                    label='Rule parameter (JSON, e.g. 3 or "^[a-z]+$")'
                                    savedValue={
                                        rule().value === undefined
                                            ? ""
                                            : JSON.stringify(rule().value)
                                    }
                                    onCommit={(text) => {
                                        const raw = text.trim();
                                        if (!raw) {
                                            updateSync(index, {
                                                value: undefined,
                                            });
                                            return;
                                        }
                                        try {
                                            updateSync(index, {
                                                value: JSON.parse(raw),
                                            });
                                        } catch {
                                            updateSync(index, { value: text });
                                        }
                                    }}
                                />
                                <TextField
                                    variant="outlined"
                                    label="Message"
                                    value={rule().message ?? ""}
                                    onValueChange={(d) =>
                                        updateSync(index, { message: d.value })
                                    }
                                />
                                <Select
                                    variant="outlined"
                                    label="Severity"
                                    items={SEVERITY_ITEMS}
                                    value={rule().severity ?? "error"}
                                    menuProps={{
                                        class: {
                                            root: selectMenuContentStyles,
                                        },
                                    }}
                                    onValueChange={(d) => {
                                        if (d.value) {
                                            updateSync(index, {
                                                severity:
                                                    d.value as CoreSeverity,
                                            });
                                        }
                                    }}
                                />
                                <Select
                                    variant="outlined"
                                    label="Trigger"
                                    items={TRIGGER_ITEMS}
                                    value={rule().trigger ?? null}
                                    menuProps={{
                                        class: {
                                            root: selectMenuContentStyles,
                                        },
                                    }}
                                    onValueChange={(d) => {
                                        updateSync(index, {
                                            trigger:
                                                (d.value as ValidationTrigger | null) ??
                                                undefined,
                                        });
                                    }}
                                />
                            </div>
                        </Card>
                    )}
                </For>

                <For each={asyncRules()} keyed={false}>
                    {(rule, index) => (
                        <Card variant="outlined">
                            <div class={cardBodyStyles}>
                                <div class={cardHeaderStyles}>
                                    <Text as="span" textStyle="labelMedium">
                                        Async rule #{index + 1}
                                    </Text>
                                    <IconButton
                                        type="button"
                                        size="small"
                                        variant="standard"
                                        color="error"
                                        aria-label="Remove async validation"
                                        icon={
                                            <LucideIcon
                                                icon={Trash2}
                                                size={14}
                                            />
                                        }
                                        onClick={() => removeAsync(index)}
                                    />
                                </div>
                                <TextField
                                    variant="outlined"
                                    label="Validator sourceId"
                                    value={rule().sourceId}
                                    onValueChange={(d) =>
                                        updateAsync(index, {
                                            sourceId: d.value,
                                        })
                                    }
                                />
                                <NumberField
                                    variant="outlined"
                                    label="Debounce (ms)"
                                    min={0}
                                    value={
                                        rule().debounceMs !== undefined
                                            ? String(rule().debounceMs)
                                            : ""
                                    }
                                    onValueChange={(d) =>
                                        updateAsync(index, {
                                            debounceMs: Number.isFinite(
                                                d.valueAsNumber,
                                            )
                                                ? d.valueAsNumber
                                                : undefined,
                                        })
                                    }
                                />
                                <TextField
                                    variant="outlined"
                                    label="Pending message"
                                    value={rule().pendingMessage ?? ""}
                                    onValueChange={(d) =>
                                        updateAsync(index, {
                                            pendingMessage: d.value,
                                        })
                                    }
                                />
                            </div>
                        </Card>
                    )}
                </For>

                <div class={actionRowStyles}>
                    <Button
                        type="button"
                        size="small"
                        variant="outlined"
                        label="Add sync rule"
                        icon={<LucideIcon icon={Plus} size={14} />}
                        onClick={addSync}
                    />
                    <Button
                        type="button"
                        size="small"
                        variant="outlined"
                        label="Add async rule"
                        icon={<LucideIcon icon={Plus} size={14} />}
                        onClick={addAsync}
                    />
                </div>
            </div>
        </InspectorSection>
    );
}

// ── Computed Value Section ───────────────────────────────────────────────────

function ComputedSectionBody(props: {
    readonly ctx: InspectorContext;
}): SolidElement {
    const comp = createMemo(() => readComputed(props.ctx.node()));
    const compKey = () => {
        const c = comp();
        return `${props.ctx.node().id}\0${c ? `${c.overridable ? "1" : "0"}:${c.exprJson}` : "__none__"}`;
    };
    const {
        value: exprJson,
        setValue: setExprJson,
        dirty,
        setDirty,
        error: err,
        setError: setErr,
    } = createKeyedDraft(
        compKey,
        () =>
            comp()?.exprJson ??
            JSON.stringify(
                { lang: "json-logic", expr: { var: "/otherField" } },
                null,
                2,
            ),
    );
    const { value: overridable, setValue: setOverridable } = createKeyedDraft(
        compKey,
        () => comp()?.overridable ?? false,
    );

    const apply = () => {
        try {
            const parsed: unknown = JSON.parse(exprJson());
            if (
                !isPlainObject(parsed) ||
                typeof parsed["lang"] !== "string" ||
                !("expr" in parsed)
            ) {
                setErr(
                    'Expression must be { "lang": "json-logic", "expr": ... }.',
                );
                return;
            }
            props.ctx.onUpdate(
                withComputed(props.ctx.node(), {
                    expr: parsed,
                    overridable: overridable(),
                }),
            );
            setDirty(false);
            setErr(null);
        } catch (e) {
            setErr(e instanceof Error ? e.message : "Invalid JSON syntax.");
        }
    };

    return (
        <InspectorSection
            title="Computed Value"
            icon={Calculator}
            summary={comp() ? "Active" : undefined}
            onReset={() =>
                props.ctx.onUpdate(withComputed(props.ctx.node(), null))
            }
            resetLabel="Remove computed expression"
        >
            <div class={stackStyles}>
                <TextArea
                    variant="outlined"
                    autoGrow
                    label="Computed expression (JSON-Logic)"
                    rows={5}
                    class={{ input: monoTextareaStyles }}
                    value={exprJson()}
                    onValueChange={(d) => {
                        setExprJson(d.value);
                        setDirty(true);
                        setErr(null);
                    }}
                />
                <div class={cardHeaderStyles}>
                    <Text as="span" textStyle="bodySmall">
                        Allow user override
                    </Text>
                    <Switch
                        aria-label="Allow user override"
                        checked={overridable()}
                        onCheckedChange={(d) => {
                            setOverridable(d.checked);
                            setDirty(true);
                        }}
                    />
                </div>
                <Show when={err()}>
                    {(msg) => (
                        <Text
                            as="p"
                            textStyle="bodySmall"
                            class={errorTextStyles}
                        >
                            {msg()}
                        </Text>
                    )}
                </Show>
                <div class={actionRowStyles}>
                    <Button
                        type="button"
                        size="small"
                        variant="filled"
                        label="Apply computed"
                        disabled={!dirty() && Boolean(comp())}
                        onClick={apply}
                    />
                </div>
            </div>
        </InspectorSection>
    );
}

// ── Effects Section ──────────────────────────────────────────────────────────

function EffectsSectionBody(props: {
    readonly ctx: InspectorContext;
}): SolidElement {
    const effects = createMemo(() => readEffects(props.ctx.node()));
    const fieldPathItems = createMemo(() =>
        props.ctx.fieldPaths().map((p) => ({ value: p, label: p })),
    );

    const updateEffect = (index: number, patch: Partial<EditableEffect>) => {
        const next = effects().map((e, i) =>
            i === index ? { ...e, ...patch } : e,
        );
        props.ctx.onUpdate(withEffects(props.ctx.node(), next));
    };

    const removeEffect = (index: number) => {
        const next = effects().filter((_, i) => i !== index);
        props.ctx.onUpdate(withEffects(props.ctx.node(), next));
    };

    const addEffect = () => {
        const target = props.ctx.fieldPaths()[0] ?? "/targetField";
        const next: EditableEffect[] = [
            ...effects(),
            { on: "change", target, action: "clear" },
        ];
        props.ctx.onUpdate(withEffects(props.ctx.node(), next));
    };

    return (
        <InspectorSection
            title="Effects"
            icon={Zap}
            summary={
                effects().length > 0 ? `${effects().length} active` : undefined
            }
            onReset={() =>
                props.ctx.onUpdate(withEffects(props.ctx.node(), []))
            }
            resetLabel="Clear all effects"
        >
            <div class={stackStyles}>
                <Show when={effects().length === 0}>
                    <Text as="p" textStyle="bodySmall" class={mutedTextStyles}>
                        Trigger side effects on other fields when this field
                        changes or blurs.
                    </Text>
                </Show>

                <For each={effects()} keyed={false}>
                    {(effect, index) => (
                        <Card variant="outlined">
                            <div class={cardBodyStyles}>
                                <div class={cardHeaderStyles}>
                                    <Text as="span" textStyle="labelMedium">
                                        Effect #{index + 1}
                                    </Text>
                                    <IconButton
                                        type="button"
                                        size="small"
                                        variant="standard"
                                        color="error"
                                        aria-label="Remove effect"
                                        icon={
                                            <LucideIcon
                                                icon={Trash2}
                                                size={14}
                                            />
                                        }
                                        onClick={() => removeEffect(index)}
                                    />
                                </div>
                                <Select
                                    variant="outlined"
                                    label="Event"
                                    items={EFFECT_EVENT_ITEMS}
                                    value={effect().on ?? "change"}
                                    menuProps={{
                                        class: {
                                            root: selectMenuContentStyles,
                                        },
                                    }}
                                    onValueChange={(d) => {
                                        if (d.value) {
                                            updateEffect(index, {
                                                on: d.value as EffectEvent,
                                            });
                                        }
                                    }}
                                />
                                <Show when={fieldPathItems().length > 0}>
                                    <Select
                                        variant="outlined"
                                        label="Target field"
                                        items={fieldPathItems()}
                                        value={
                                            props.ctx
                                                .fieldPaths()
                                                .includes(effect().target)
                                                ? effect().target
                                                : null
                                        }
                                        menuProps={{
                                            class: {
                                                root: selectMenuContentStyles,
                                            },
                                        }}
                                        onValueChange={(d) => {
                                            if (d.value) {
                                                updateEffect(index, {
                                                    target: d.value,
                                                });
                                            }
                                        }}
                                    />
                                </Show>
                                <TextField
                                    variant="outlined"
                                    label="Target path"
                                    value={effect().target}
                                    onValueChange={(d) =>
                                        updateEffect(index, { target: d.value })
                                    }
                                />
                                <Select
                                    variant="outlined"
                                    label="Action"
                                    items={EFFECT_ACTION_ITEMS}
                                    value={
                                        EFFECT_ACTION_ITEMS.some(
                                            (item) =>
                                                item.value === effect().action,
                                        )
                                            ? effect().action
                                            : null
                                    }
                                    menuProps={{
                                        class: {
                                            root: selectMenuContentStyles,
                                        },
                                    }}
                                    onValueChange={(d) => {
                                        if (d.value) {
                                            updateEffect(index, {
                                                action: d.value as CoreEffectAction,
                                            });
                                        }
                                    }}
                                />
                                <Show when={effect().action === "set"}>
                                    <JsonDraftField
                                        label="Value (JSON or expression)"
                                        savedValue={effect().valueJson ?? ""}
                                        strictJson
                                        onCommit={(raw) =>
                                            updateEffect(index, {
                                                valueJson: raw,
                                            })
                                        }
                                    />
                                </Show>
                            </div>
                        </Card>
                    )}
                </For>

                <div class={actionRowStyles}>
                    <Button
                        type="button"
                        size="small"
                        variant="outlined"
                        label="Add effect"
                        icon={<LucideIcon icon={Plus} size={14} />}
                        onClick={addEffect}
                    />
                </div>
            </div>
        </InspectorSection>
    );
}

export const FIELD_BEHAVIOR_SECTIONS: readonly InspectorSectionRegistration[] =
    [
        {
            id: "builtin-default-value",
            match: isFieldNode,
            order: 25,
            render: (ctx) => <DefaultValueSectionBody ctx={ctx} />,
        },
        {
            id: "builtin-validations",
            match: isFieldNode,
            order: 35,
            render: (ctx) => <ValidationsSectionBody ctx={ctx} />,
        },
        {
            id: "builtin-computed",
            match: isFieldNode,
            order: 40,
            render: (ctx) => <ComputedSectionBody ctx={ctx} />,
        },
        {
            id: "builtin-effects",
            match: isFieldNode,
            order: 45,
            render: (ctx) => <EffectsSectionBody ctx={ctx} />,
        },
    ];
