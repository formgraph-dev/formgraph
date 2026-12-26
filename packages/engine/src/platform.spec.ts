import type { FormSchema } from "@formgraph/schema";
import { describe, expect, it } from "vitest";

import {
    createFormEngine,
    createRegistry,
    definePlugin,
    encodeFieldIds,
    formatTestId,
    type FocusDriver,
    type Platform,
} from "./core.js";

function makeSchema(): FormSchema {
    return {
        schemaVersion: "1.0.0",
        formId: "platform-test",
        structure: [
            {
                kind: "field",
                id: "email",
                fieldType: "text",
                label: "Email",
            },
            {
                kind: "array",
                id: "items",
                item: {
                    kind: "group",
                    id: "item",
                    children: [
                        {
                            kind: "field",
                            id: "city",
                            fieldType: "text",
                            label: "City",
                        },
                    ],
                },
            },
        ],
    };
}

describe("Platform, FieldIds, testIds, and FocusDriver", () => {
    it("encodes deterministic HTML ids and formats positional testIds", () => {
        const ids = encodeFieldIds("items[#k1].city", "checkout");
        expect(ids.input).toBe("checkout-items-_rk1-city");
        expect(ids.label).toBe("checkout-items-_rk1-city-label");
        expect(ids.feedback).toBe("checkout-items-_rk1-city-feedback");
        expect(ids.description).toBe("checkout-items-_rk1-city-desc");

        expect(formatTestId("items[0].city")).toBe("items.0.city");
        expect(formatTestId("items[0].city", { prefix: "checkout" })).toBe(
            "checkout:items.0.city",
        );
        expect(
            formatTestId("items[0].city", {
                format: (p) => `custom-${p}`,
            }),
        ).toBe("custom-items[0].city");
    });

    it("supports registerElement stack, focusDriver, nextFrame retry, and row removal cleanup", async () => {
        const frames: Array<() => void> = [];
        const platform: Platform = {
            now: () => 42,
            setTimeout: () => 1,
            clearTimeout: () => {},
            nextFrame: (fn) => {
                frames.push(fn);
            },
            dev: true,
        };
        const focused: unknown[] = [];
        const focusDriver: FocusDriver = {
            focus: (el) => {
                focused.push(el);
                return true;
            },
        };

        const engine = createFormEngine({
            schema: makeSchema(),
            platform,
            focusDriver,
            idPrefix: "f1",
            testIds: { prefix: "p" },
        });

        expect(engine.field("email").ids.input).toBe("f1-email");
        expect(engine.field("email").get().testId).toBe("p:email");

        const el1 = { name: "base" };
        const el2 = { name: "overlay" };
        const u1 = engine.field("email").registerElement(el1);
        const u2 = engine.field("email").registerElement(el2);

        expect(await engine.field("email").focus()).toBe(true);
        expect(focused).toEqual([el2]);

        u2();
        expect(await engine.field("email").focus()).toBe(true);
        expect(focused).toEqual([el2, el1]);

        u1();
        // Deferred mount after nextFrame
        const pendingFocus = engine.field("email").focus();
        expect(frames).toHaveLength(1);
        const el3 = { name: "late" };
        engine.field("email").registerElement(el3);
        frames.shift()!();
        expect(await pendingFocus).toBe(true);
        expect(focused[focused.length - 1]).toBe(el3);

        // Row removal clears registered element
        engine.array("items").append({ city: "Berlin" });
        expect(engine.field("items[0].city").get().testId).toBe(
            "p:items.0.city",
        );
        engine.field("items[0].city").registerElement({ name: "row0" });
        engine.array("items").remove(0);

        const removedFocus = engine.field("items[0].city").focus();
        frames.shift()!();
        expect(await removedFocus).toBe(false);

        engine.dispose();
    });

    it("accepts Partial<Platform>, testIds: false, and invokes reveal() hooks during focus()", async () => {
        const revealed: string[] = [];
        const focused: unknown[] = [];
        const el = { name: "revealed-el" };

        const revealPlugin = definePlugin("x-test-reveal", {
            setup(ctx) {
                ctx.onReveal((dp) => {
                    revealed.push(dp);
                    engine.field(dp).registerElement(el);
                });
                return {};
            },
        });

        const engine = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "reveal-test",
                structure: [
                    {
                        kind: "field",
                        id: "email",
                        fieldType: "text",
                        label: "Email",
                    },
                ],
            },
            registry: createRegistry().plugin(revealPlugin),
            platform: { dev: false },
            testIds: false,
            focusDriver: {
                focus(target) {
                    focused.push(target);
                    return true;
                },
            },
        });

        expect(engine.field("email").get().testId).toBe("");
        expect(await engine.field("email").focus()).toBe(true);
        expect(revealed).toEqual(["email"]);
        expect(focused).toEqual([el]);

        engine.dispose();
    });

    it("removes only its own element registration token and preserves registrations on rolled-back batch", async () => {
        const focused: unknown[] = [];
        const engine = createFormEngine({
            schema: {
                schemaVersion: "1.0",
                formId: "elem-token",
                structure: [
                    {
                        kind: "field",
                        id: "title",
                        fieldType: "text",
                        label: "Title",
                    },
                    {
                        kind: "array",
                        id: "items",
                        item: {
                            kind: "group",
                            id: "row",
                            dataScope: true,
                            children: [
                                {
                                    kind: "field",
                                    id: "name",
                                    fieldType: "text",
                                    label: "Name",
                                },
                            ],
                        },
                    },
                ],
            },
            focusDriver: {
                focus(target) {
                    focused.push(target);
                    return true;
                },
            },
        });

        const elA = { id: "A" };
        const elB = { id: "B" };
        const unregA1 = engine.field("title").registerElement(elA);
        const unregB = engine.field("title").registerElement(elB);
        const unregA2 = engine.field("title").registerElement(elA);

        // Cleaning up the first A must keep the latest A at top of stack.
        unregA1();
        expect(await engine.field("title").focus()).toBe(true);
        expect(focused[focused.length - 1]).toBe(elA);
        unregA2();
        unregB();

        // Rolled-back batch that removes a row must preserve its element registration.
        engine.array("items").append({ name: "Row 0" });
        const rowEl = { id: "row-0" };
        const unregRow = engine.field("items[0].name").registerElement(rowEl);
        expect(() => {
            engine.batch(() => {
                engine.array("items").remove(0);
                throw new Error("rollback");
            });
        }).toThrow("rollback");
        expect(await engine.field("items[0].name").focus()).toBe(true);
        expect(focused[focused.length - 1]).toBe(rowEl);

        unregRow();
        engine.dispose();
    });
});
