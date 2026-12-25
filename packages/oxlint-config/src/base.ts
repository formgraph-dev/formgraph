import { defineConfig } from "oxlint";

const base = createConfig();

export default base;

export function createConfig() {
    return defineConfig({
        plugins: ["jsdoc", "promise", "vitest"],
        rules: {
            // Vitest's `expect` takes a message to show when the assertion fails: `expect(value, name)`.
            "vitest/valid-expect": ["warn", { maxArgs: 2 }],
        },
    });
}
