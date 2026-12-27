import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import dts from "unplugin-dts/vite";
import type { Plugin } from "vite";

import {
    type BaseConfigOptions,
    createConfig as baseCreateConfig,
} from "./base.ts";

const config = createConfig();

export default config;

export type LibraryConfigOptions = BaseConfigOptions & {
    typesTsConfigPath?: string;
    dtsProcessor?: Exclude<Parameters<typeof dts>["0"], undefined>["processor"];
    bundleTypes?: Exclude<
        Parameters<typeof dts>["0"],
        undefined
    >["bundleTypes"];
};

function emitCjsDeclarationsPlugin(): Plugin {
    let outDir = "dist";
    return {
        name: "formgraph:emit-cjs-dts",
        apply: "build",
        configResolved(resolved) {
            outDir = resolve(resolved.root, resolved.build.outDir);
        },
        async closeBundle() {
            const rewriteDir = async (dir: string): Promise<void> => {
                const entries = await readdir(dir, { withFileTypes: true });
                for (const entry of entries) {
                    const fullPath = join(dir, entry.name);
                    if (entry.isDirectory()) {
                        await rewriteDir(fullPath);
                    } else if (entry.isFile() && entry.name.endsWith(".d.ts")) {
                        const content = await readFile(fullPath, "utf8");
                        // Rewrite relative `.js` specifiers to `.cjs` so TypeScript resolves
                        // the `.d.cts` graph under `--module node18` / `nodenext`, and drop the
                        // ESM source map comment.
                        const cjsContent = content
                            .replace(
                                /(from\s+["']\.\.?\/[^"']+?)\.js(["'])/g,
                                "$1.cjs$2",
                            )
                            .replace(
                                /(import\(\s*["']\.\.?\/[^"']+?)\.js(["']\s*\))/g,
                                "$1.cjs$2",
                            )
                            .replace(/\n?\/\/# sourceMappingURL=.*$/m, "");
                        const ctsPath = `${fullPath.slice(0, -".d.ts".length)}.d.cts`;
                        await writeFile(ctsPath, cjsContent, "utf8");
                    }
                }
            };
            await rewriteDir(outDir);
        },
    };
}

export function createConfig(options?: LibraryConfigOptions) {
    const typesTsConfigPath =
        options?.typesTsConfigPath || "./tsconfig.types.json";
    const lib = options?.overrides?.build?.lib;
    const formats =
        lib && typeof lib === "object" && "formats" in lib
            ? lib.formats
            : undefined;
    const emitsCjs = Array.isArray(formats) && formats.includes("cjs");

    return baseCreateConfig({
        ...options,
        externalizeDeps: options?.externalizeDeps ?? true,
        overrides: {
            ...options?.overrides,
            plugins: [
                dts({
                    pathsToAliases: true,
                    ...(options?.dtsProcessor !== undefined
                        ? { processor: options.dtsProcessor }
                        : {}),
                    bundleTypes:
                        typeof options?.bundleTypes === "boolean"
                            ? options.bundleTypes
                                ? {
                                      extractorConfig: {
                                          compiler: {
                                              tsconfigFilePath:
                                                  typesTsConfigPath,
                                          },
                                      },
                                  }
                                : false
                            : (options?.bundleTypes ?? false),
                    tsconfigPath: typesTsConfigPath,
                }),
                ...(emitsCjs ? [emitCjsDeclarationsPlugin()] : []),
                ...(options?.overrides?.plugins ?? []),
            ],
        },
    });
}
