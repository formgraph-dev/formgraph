import { css } from "$css";
import type {
    ConflictPolicy,
    DisabledPolicy,
    HiddenPolicy,
    LoadMissingPolicy,
    ReloadPolicy,
    RevalidationMode,
    SubmissionMode,
    ValidationMode,
} from "@formgraph/schema";
import { Button } from "@pureform/solid-web/button";
import { NumberField } from "@pureform/solid-web/number-field";
import { Select } from "@pureform/solid-web/select";
import { Switch } from "@pureform/solid-web/switch";
import { Text } from "@pureform/solid-web/text";
import { TextArea } from "@pureform/solid-web/text-area";
import { TextField } from "@pureform/solid-web/text-field";
import { Download, Globe, Send, Shield, ShieldCheck } from "lucide";
import {
    createEffect,
    createMemo,
    createSignal,
    Show,
    type Element as SolidElement,
} from "solid-js";

import { mutateFormSchemaJson, readFormSettings } from "../formSettingsHelpers";
import { InspectorSection, selectMenuContentStyles } from "./InspectorSection";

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

const monoTextareaStyles = css({
    fontFamily: "mono",
    fontSize: "0.75rem",
});

const errorTextStyles = css({
    color: "error",
});

const HIDDEN_POLICY_ITEMS = [
    { value: "keep", label: "Keep value" },
    { value: "exclude", label: "Exclude from submit" },
    { value: "clear", label: "Clear when hidden" },
];

const DISABLED_POLICY_ITEMS = [
    { value: "keep", label: "Keep value" },
    { value: "exclude", label: "Exclude from submit" },
];

const VALIDATION_MODE_ITEMS = [
    { value: "change", label: "On change" },
    { value: "blur", label: "On blur" },
    { value: "submit", label: "On submit" },
    { value: "touched", label: "After touched" },
];

const REVALIDATE_ITEMS = [
    { value: "change", label: "On change" },
    { value: "blur", label: "On blur" },
    { value: "submit", label: "On submit" },
];

const RELOAD_POLICY_ITEMS = [
    { value: "preserve-edits", label: "Preserve user edits" },
    { value: "replace", label: "Replace all" },
    { value: "replace-unchanged", label: "Replace unchanged" },
];

const LOAD_MISSING_ITEMS = [
    { value: "default", label: "Use defaults" },
    { value: "empty", label: "Leave empty" },
];

const SUBMISSION_MODE_ITEMS = [
    { value: "full", label: "Full payload" },
    { value: "patch", label: "Changed fields (patch)" },
];

const CONFLICT_POLICY_ITEMS = [
    { value: "block", label: "Block on conflict" },
    { value: "allow", label: "Allow overwrite" },
];

export interface FormSettingsSectionsProps {
    readonly schemaText: string;
    readonly onChangeSchemaText: (next: string) => void;
}

export function FormSettingsSections(
    props: FormSettingsSectionsProps,
): SolidElement {
    const settings = createMemo(() => readFormSettings(props.schemaText));

    const mutate = (fn: (schema: Record<string, unknown>) => void) => {
        const next = mutateFormSchemaJson(props.schemaText, fn);
        if (next) props.onChangeSchemaText(next);
    };

    const [localesJson, setLocalesJson] = createSignal("");
    const [localesErr, setLocalesErr] = createSignal<string | null>(null);
    const [localesDirty, setLocalesDirty] = createSignal(false);

    createEffect(
        () => settings().localesJson,
        (json) => {
            setLocalesJson(json);
            setLocalesErr(null);
            setLocalesDirty(false);
        },
    );

    const applyLocalesJson = () => {
        const trimmed = localesJson().trim();
        if (!trimmed) {
            mutate((s) => {
                delete s["locales"];
            });
            setLocalesErr(null);
            setLocalesDirty(false);
            return;
        }
        try {
            const parsed: unknown = JSON.parse(trimmed);
            if (
                !parsed ||
                typeof parsed !== "object" ||
                Array.isArray(parsed)
            ) {
                setLocalesErr("Locales must be a JSON object.");
                return;
            }
            mutate((s) => {
                s["locales"] = parsed;
            });
            setLocalesErr(null);
            setLocalesDirty(false);
        } catch (e) {
            setLocalesErr(
                e instanceof Error ? e.message : "Invalid JSON syntax.",
            );
        }
    };

    return (
        <div class={stackStyles}>
            <InspectorSection
                title="Data Policies"
                icon={Shield}
                summary={settings().policies.whenHidden}
                onReset={() =>
                    mutate((s) => {
                        delete s["policies"];
                    })
                }
                resetLabel="Reset policies"
            >
                <div class={stackStyles}>
                    <Select
                        variant="outlined"
                        label="Hidden fields policy"
                        items={HIDDEN_POLICY_ITEMS}
                        value={settings().policies.whenHidden ?? null}
                        menuProps={{ class: { root: selectMenuContentStyles } }}
                        onValueChange={(d) => {
                            const val = d.value as HiddenPolicy | null;
                            mutate((s) => {
                                const cur = {
                                    ...((s["policies"] as Record<
                                        string,
                                        unknown
                                    >) ?? {}),
                                };
                                if (val) cur["whenHidden"] = val;
                                else delete cur["whenHidden"];
                                if (Object.keys(cur).length > 0) {
                                    s["policies"] = cur;
                                } else {
                                    delete s["policies"];
                                }
                            });
                        }}
                    />
                    <Select
                        variant="outlined"
                        label="Disabled fields policy"
                        items={DISABLED_POLICY_ITEMS}
                        value={settings().policies.whenDisabled ?? null}
                        menuProps={{ class: { root: selectMenuContentStyles } }}
                        onValueChange={(d) => {
                            const val = d.value as DisabledPolicy | null;
                            mutate((s) => {
                                const cur = {
                                    ...((s["policies"] as Record<
                                        string,
                                        unknown
                                    >) ?? {}),
                                };
                                if (val) cur["whenDisabled"] = val;
                                else delete cur["whenDisabled"];
                                if (Object.keys(cur).length > 0) {
                                    s["policies"] = cur;
                                } else {
                                    delete s["policies"];
                                }
                            });
                        }}
                    />
                </div>
            </InspectorSection>

            <InspectorSection
                title="Validation Strategy"
                icon={ShieldCheck}
                summary={settings().validation.mode}
                onReset={() =>
                    mutate((s) => {
                        delete s["validation"];
                    })
                }
                resetLabel="Reset validation config"
            >
                <div class={stackStyles}>
                    <Select
                        variant="outlined"
                        label="Validation mode"
                        items={VALIDATION_MODE_ITEMS}
                        value={settings().validation.mode ?? null}
                        menuProps={{ class: { root: selectMenuContentStyles } }}
                        onValueChange={(d) => {
                            const val = d.value as ValidationMode | null;
                            mutate((s) => {
                                const cur = {
                                    ...((s["validation"] as Record<
                                        string,
                                        unknown
                                    >) ?? {}),
                                };
                                if (val) cur["mode"] = val;
                                else delete cur["mode"];
                                if (Object.keys(cur).length > 0) {
                                    s["validation"] = cur;
                                } else {
                                    delete s["validation"];
                                }
                            });
                        }}
                    />
                    <Select
                        variant="outlined"
                        label="Revalidate on"
                        items={REVALIDATE_ITEMS}
                        value={settings().validation.revalidate ?? null}
                        menuProps={{ class: { root: selectMenuContentStyles } }}
                        onValueChange={(d) => {
                            const val = d.value as RevalidationMode | null;
                            mutate((s) => {
                                const cur = {
                                    ...((s["validation"] as Record<
                                        string,
                                        unknown
                                    >) ?? {}),
                                };
                                if (val) cur["revalidate"] = val;
                                else delete cur["revalidate"];
                                if (Object.keys(cur).length > 0) {
                                    s["validation"] = cur;
                                } else {
                                    delete s["validation"];
                                }
                            });
                        }}
                    />
                    <div class={toggleRowStyles}>
                        <Text as="span" textStyle="bodySmall">
                            Bail on first error
                        </Text>
                        <Switch
                            aria-label="Bail on first error"
                            checked={settings().validation.bail === true}
                            onCheckedChange={(d) => {
                                mutate((s) => {
                                    const cur = {
                                        ...((s["validation"] as Record<
                                            string,
                                            unknown
                                        >) ?? {}),
                                    };
                                    if (d.checked) cur["bail"] = true;
                                    else delete cur["bail"];
                                    if (Object.keys(cur).length > 0) {
                                        s["validation"] = cur;
                                    } else {
                                        delete s["validation"];
                                    }
                                });
                            }}
                        />
                    </div>
                </div>
            </InspectorSection>

            <InspectorSection
                title="Entity Load"
                icon={Download}
                summary={settings().load?.entitySourceId || undefined}
                onReset={() =>
                    mutate((s) => {
                        delete s["load"];
                    })
                }
                resetLabel="Clear load config"
            >
                <div class={stackStyles}>
                    <TextField
                        variant="outlined"
                        label="Entity source ID"
                        placeholder="users"
                        value={settings().load?.entitySourceId ?? ""}
                        onValueChange={(d) => {
                            const val = d.value.trim();
                            mutate((s) => {
                                if (!val) {
                                    delete s["load"];
                                    return;
                                }
                                const cur = {
                                    ...((s["load"] as Record<
                                        string,
                                        unknown
                                    >) ?? {}),
                                    entitySourceId: val,
                                    paramKey:
                                        (
                                            s["load"] as
                                                | Record<string, unknown>
                                                | undefined
                                        )?.["paramKey"] || "id",
                                };
                                s["load"] = cur;
                            });
                        }}
                    />
                    <Show when={settings().load}>
                        {(load) => (
                            <>
                                <TextField
                                    variant="outlined"
                                    label="Param key"
                                    value={load().paramKey}
                                    onValueChange={(d) =>
                                        mutate((s) => {
                                            const cur = {
                                                ...((s["load"] as Record<
                                                    string,
                                                    unknown
                                                >) ?? {}),
                                                paramKey:
                                                    d.value.trim() || "id",
                                            };
                                            s["load"] = cur;
                                        })
                                    }
                                />
                                <Select
                                    variant="outlined"
                                    label="Reload policy"
                                    items={RELOAD_POLICY_ITEMS}
                                    value={load().reloadPolicy ?? null}
                                    menuProps={{
                                        class: {
                                            root: selectMenuContentStyles,
                                        },
                                    }}
                                    onValueChange={(d) =>
                                        mutate((s) => {
                                            const cur = {
                                                ...((s["load"] as Record<
                                                    string,
                                                    unknown
                                                >) ?? {}),
                                            };
                                            if (d.value) {
                                                cur["reloadPolicy"] =
                                                    d.value as ReloadPolicy;
                                            } else {
                                                delete cur["reloadPolicy"];
                                            }
                                            s["load"] = cur;
                                        })
                                    }
                                />
                                <Select
                                    variant="outlined"
                                    label="Missing entity"
                                    items={LOAD_MISSING_ITEMS}
                                    value={load().missing ?? null}
                                    menuProps={{
                                        class: {
                                            root: selectMenuContentStyles,
                                        },
                                    }}
                                    onValueChange={(d) =>
                                        mutate((s) => {
                                            const cur = {
                                                ...((s["load"] as Record<
                                                    string,
                                                    unknown
                                                >) ?? {}),
                                            };
                                            if (d.value) {
                                                cur["missing"] =
                                                    d.value as LoadMissingPolicy;
                                            } else {
                                                delete cur["missing"];
                                            }
                                            s["load"] = cur;
                                        })
                                    }
                                />
                            </>
                        )}
                    </Show>
                </div>
            </InspectorSection>

            <InspectorSection
                title="Submission"
                icon={Send}
                summary={settings().submission?.targetId || undefined}
                onReset={() =>
                    mutate((s) => {
                        delete s["submission"];
                    })
                }
                resetLabel="Clear submission config"
            >
                <div class={stackStyles}>
                    <TextField
                        variant="outlined"
                        label="Target ID"
                        placeholder="submitOrder"
                        value={settings().submission?.targetId ?? ""}
                        onValueChange={(d) => {
                            const val = d.value.trim();
                            mutate((s) => {
                                if (!val) {
                                    delete s["submission"];
                                    return;
                                }
                                s["submission"] = {
                                    ...((s["submission"] as Record<
                                        string,
                                        unknown
                                    >) ?? {}),
                                    targetId: val,
                                };
                            });
                        }}
                    />
                    <Show when={settings().submission}>
                        {(sub) => (
                            <>
                                <Select
                                    variant="outlined"
                                    label="Payload mode"
                                    items={SUBMISSION_MODE_ITEMS}
                                    value={sub().mode ?? null}
                                    menuProps={{
                                        class: {
                                            root: selectMenuContentStyles,
                                        },
                                    }}
                                    onValueChange={(d) =>
                                        mutate((s) => {
                                            const cur = {
                                                ...((s["submission"] as Record<
                                                    string,
                                                    unknown
                                                >) ?? {}),
                                            };
                                            if (d.value) {
                                                cur["mode"] =
                                                    d.value as SubmissionMode;
                                            } else {
                                                delete cur["mode"];
                                            }
                                            s["submission"] = cur;
                                        })
                                    }
                                />
                                <Select
                                    variant="outlined"
                                    label="Conflict policy"
                                    items={CONFLICT_POLICY_ITEMS}
                                    value={sub().conflicts ?? null}
                                    menuProps={{
                                        class: {
                                            root: selectMenuContentStyles,
                                        },
                                    }}
                                    onValueChange={(d) =>
                                        mutate((s) => {
                                            const cur = {
                                                ...((s["submission"] as Record<
                                                    string,
                                                    unknown
                                                >) ?? {}),
                                            };
                                            if (d.value) {
                                                cur["conflicts"] =
                                                    d.value as ConflictPolicy;
                                            } else {
                                                delete cur["conflicts"];
                                            }
                                            s["submission"] = cur;
                                        })
                                    }
                                />
                                <NumberField
                                    variant="outlined"
                                    label="Timeout (ms)"
                                    min={0}
                                    value={
                                        sub().timeoutMs !== undefined
                                            ? String(sub().timeoutMs)
                                            : ""
                                    }
                                    onValueChange={(d) =>
                                        mutate((s) => {
                                            const cur = {
                                                ...((s["submission"] as Record<
                                                    string,
                                                    unknown
                                                >) ?? {}),
                                            };
                                            if (
                                                Number.isFinite(d.valueAsNumber)
                                            ) {
                                                cur["timeoutMs"] =
                                                    d.valueAsNumber;
                                            } else {
                                                delete cur["timeoutMs"];
                                            }
                                            s["submission"] = cur;
                                        })
                                    }
                                />
                                <div class={toggleRowStyles}>
                                    <Text as="span" textStyle="bodySmall">
                                        Await async validators
                                    </Text>
                                    <Switch
                                        aria-label="Await async validators"
                                        checked={sub().awaitAsync === true}
                                        onCheckedChange={(d) =>
                                            mutate((s) => {
                                                const cur = {
                                                    ...((s[
                                                        "submission"
                                                    ] as Record<
                                                        string,
                                                        unknown
                                                    >) ?? {}),
                                                };
                                                if (d.checked) {
                                                    cur["awaitAsync"] = true;
                                                } else {
                                                    delete cur["awaitAsync"];
                                                }
                                                s["submission"] = cur;
                                            })
                                        }
                                    />
                                </div>
                            </>
                        )}
                    </Show>
                </div>
            </InspectorSection>

            <InspectorSection
                title="Localization"
                icon={Globe}
                summary={settings().localeSourceId || undefined}
                onReset={() =>
                    mutate((s) => {
                        delete s["localeSourceId"];
                        delete s["locales"];
                    })
                }
                resetLabel="Clear localization config"
            >
                <div class={stackStyles}>
                    <TextField
                        variant="outlined"
                        label="Locale source ID"
                        placeholder="i18nProvider"
                        value={settings().localeSourceId}
                        onValueChange={(d) => {
                            const val = d.value.trim();
                            mutate((s) => {
                                if (val) s["localeSourceId"] = val;
                                else delete s["localeSourceId"];
                            });
                        }}
                    />
                    <TextArea
                        variant="outlined"
                        label="Inline locale bundles (JSON)"
                        rows={4}
                        class={{ input: monoTextareaStyles }}
                        value={localesJson()}
                        onValueChange={(d) => {
                            setLocalesJson(d.value);
                            setLocalesDirty(true);
                            setLocalesErr(null);
                        }}
                    />
                    <Show when={localesErr()}>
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
                    <Button
                        type="button"
                        size="small"
                        variant="filled"
                        label="Apply locales"
                        disabled={!localesDirty()}
                        onClick={applyLocalesJson}
                    />
                </div>
            </InspectorSection>
        </div>
    );
}
