import { describe, expect, test } from "bun:test";

import { checkFile } from "./check-portability.ts";

describe("scripts/check-portability", () => {
    test("ignores property names, strings, comments, destructuring property keys, and hoisted var bindings", async () => {
        const source = `
// Buffer window document
export const labels = { document: "Document", window: "window" };
export function read(source) {
    const { document: local } = source;
    if (local) {
        var window = local;
    }
    return window;
}
`;
        expect(await checkFile("fixture.js", source)).toEqual([]);
    });

    test("reports real forbidden globals, dynamic code execution, and node: specifiers", async () => {
        const source = `
import fs from "node:fs";
export function bad(obj) {
    const { [document]: computed } = obj;
    return [fs, computed, window.location, process.env, eval("1"), new Function("return 1")];
}
`;
        const violations = await checkFile("bad.js", source);
        expect(violations.map((v) => v.message)).toEqual([
            "forbidden 'node:' specifier 'node:fs'",
            "forbidden ES2020/Hermes global 'document'",
            "forbidden ES2020/Hermes global 'window'",
            "forbidden Node global 'process.env'",
            "forbidden dynamic 'eval(...)'",
            "forbidden dynamic 'new Function(...)'",
        ]);
    });

    test("reports the offending token's actual line for multiline expressions", async () => {
        const source = "export const bad =\n  window.location;\n";
        const violations = await checkFile("multiline.js", source);
        expect(violations).toEqual([
            {
                message: "forbidden ES2020/Hermes global 'window'",
                line: 2,
            },
        ]);
    });
});
