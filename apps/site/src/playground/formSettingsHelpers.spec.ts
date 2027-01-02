import type { Node } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    mutateFormSchemaJson,
    readFormSettings,
    readLocalizableProp,
    withLocalizableProp,
} from "./formSettingsHelpers";

describe("formSettingsHelpers", () => {
    it("reads and mutates form-level policies, validation, load, submission, and locales", () => {
        const initial = JSON.stringify({
            schemaVersion: "1.0.0",
            formId: "demo",
            nodes: [],
        });
        const updated = mutateFormSchemaJson(initial, (s) => {
            s["policies"] = { whenHidden: "clear", whenDisabled: "exclude" };
            s["validation"] = {
                mode: "blur",
                revalidate: "change",
                bail: true,
            };
            s["load"] = { entitySourceId: "users", paramKey: "userId" };
            s["submission"] = {
                targetId: "saveUser",
                mode: "patch",
                awaitAsync: true,
                timeoutMs: 5000,
            };
            s["localeSourceId"] = "i18nBundle";
        });
        expect(updated).not.toBeNull();
        const settings = readFormSettings(updated!);
        expect(settings.policies).toEqual({
            whenHidden: "clear",
            whenDisabled: "exclude",
        });
        expect(settings.validation).toEqual({
            mode: "blur",
            revalidate: "change",
            bail: true,
        });
        expect(settings.load?.entitySourceId).toBe("users");
        expect(settings.submission?.targetId).toBe("saveUser");
        expect(settings.localeSourceId).toBe("i18nBundle");
    });

    it("toggles node label between plain string and LocalizableString while preserving extra params", () => {
        const base = {
            kind: "field",
            id: "email",
            fieldType: "text",
            label: "Email",
        } as unknown as Node;

        const localized = withLocalizableProp(base, "label", {
            localized: true,
            key: "fields.email.label",
            defaultText: "Email address",
        });
        expect(readLocalizableProp(localized, "label")).toEqual({
            isLocalized: true,
            text: "Email address",
            key: "fields.email.label",
            defaultText: "Email address",
        });

        const localizedEmptyDefault = withLocalizableProp(base, "description", {
            localized: true,
            key: "fields.email.description",
            defaultText: "",
        });
        expect(
            (localizedEmptyDefault as unknown as Record<string, unknown>)[
                "description"
            ],
        ).toEqual({
            key: "fields.email.description",
            default: "",
        });

        const plain = withLocalizableProp(localized, "label", {
            localized: false,
            text: "Work Email",
        });
        expect(readLocalizableProp(plain, "label").isLocalized).toBe(false);
        expect(readLocalizableProp(plain, "label").text).toBe("Work Email");
    });
});
