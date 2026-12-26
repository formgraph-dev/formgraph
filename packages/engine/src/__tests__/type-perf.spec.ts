import type { Field, FormSchema } from "@formgraph/schema";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
    createFormEngine,
    createRegistry,
    type CoreRegistryEntries,
    type PathsOf,
    type TypedSchema,
    type ValueAt,
    type ValuesOf,
} from "../core.js";

// Build a 50-field typed tuple repeated across 10 groups = 500 field nodes
// to verify TypeScript type inference stays fast and within depth limits.
type GroupFields<Prefix extends string> = readonly [
    {
        readonly kind: "field";
        readonly id: `${Prefix}00`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}01`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}02`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}03`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}04`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}05`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}06`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}07`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}08`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}09`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}10`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}11`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}12`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}13`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}14`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}15`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}16`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}17`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}18`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}19`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}20`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}21`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}22`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}23`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}24`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}25`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}26`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}27`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}28`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}29`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}30`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}31`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}32`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}33`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}34`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}35`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}36`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}37`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}38`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}39`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}40`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}41`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}42`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}43`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}44`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}45`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}46`;
        readonly fieldType: "text";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}47`;
        readonly fieldType: "number";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}48`;
        readonly fieldType: "boolean";
    },
    {
        readonly kind: "field";
        readonly id: `${Prefix}49`;
        readonly fieldType: "text";
    },
];

type Schema500 = {
    readonly schemaVersion: "0.1";
    readonly formId: "perf-500";
    readonly structure: readonly [
        {
            readonly kind: "group";
            readonly id: "g0";
            readonly dataScope: true;
            readonly children: GroupFields<"f">;
        },
        {
            readonly kind: "group";
            readonly id: "g1";
            readonly dataScope: true;
            readonly children: GroupFields<"f">;
        },
        {
            readonly kind: "group";
            readonly id: "g2";
            readonly dataScope: true;
            readonly children: GroupFields<"f">;
        },
        {
            readonly kind: "group";
            readonly id: "g3";
            readonly dataScope: true;
            readonly children: GroupFields<"f">;
        },
        {
            readonly kind: "group";
            readonly id: "g4";
            readonly dataScope: true;
            readonly children: GroupFields<"f">;
        },
        {
            readonly kind: "group";
            readonly id: "g5";
            readonly dataScope: true;
            readonly children: GroupFields<"f">;
        },
        {
            readonly kind: "group";
            readonly id: "g6";
            readonly dataScope: true;
            readonly children: GroupFields<"f">;
        },
        {
            readonly kind: "group";
            readonly id: "g7";
            readonly dataScope: true;
            readonly children: GroupFields<"f">;
        },
        {
            readonly kind: "group";
            readonly id: "g8";
            readonly dataScope: true;
            readonly children: GroupFields<"f">;
        },
        {
            readonly kind: "group";
            readonly id: "g9";
            readonly dataScope: true;
            readonly children: GroupFields<"f">;
        },
    ];
};

describe("500-node type inference & runtime perf (Phase 6)", () => {
    it("infers types cleanly on a 500-node schema without hitting recursion limits", () => {
        type V = ValuesOf<TypedSchema<CoreRegistryEntries, Schema500>>;
        type P = PathsOf<V>;

        expectTypeOf<"g0.f00">().toExtend<P>();
        expectTypeOf<"g9.f49">().toExtend<P>();
        expectTypeOf<ValueAt<V, "g0.f00">>().toEqualTypeOf<string>();
        expectTypeOf<ValueAt<V, "g4.f21">>().toEqualTypeOf<number | null>();
        expectTypeOf<ValueAt<V, "g9.f48">>().toEqualTypeOf<boolean>();

        const reg = createRegistry();
        const structure = Array.from({ length: 10 }, (_, g) => ({
            kind: "group" as const,
            id: `g${String(g)}`,
            dataScope: true as const,
            children: Array.from({ length: 50 }, (_, f): Field =>
                f % 3 === 0
                    ? {
                          kind: "field",
                          id: `f${String(f).padStart(2, "0")}`,
                          fieldType: "text",
                      }
                    : f % 3 === 1
                      ? {
                            kind: "field",
                            id: `f${String(f).padStart(2, "0")}`,
                            fieldType: "number",
                        }
                      : {
                            kind: "field",
                            id: `f${String(f).padStart(2, "0")}`,
                            fieldType: "boolean",
                        },
            ),
        }));
        const runtimeSchema: FormSchema = {
            schemaVersion: "0.1",
            formId: "perf-500",
            structure,
        };

        const engine = createFormEngine({
            schema: runtimeSchema,
            registry: reg,
        });
        engine.setValue("g9.f49", "ok");
        expect(engine.getValue("g9.f49")).toBe("ok");
    });
});
