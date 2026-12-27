import { defineConfig } from "@pandacss/dev";
import basePreset from "@pandacss/preset-base";
import pandaPreset from "@pandacss/preset-panda";
import typographyPreset from "@pandacss/preset-typography";
import { compilePreset } from "@pureform/panda-adapter";

import { staticCss } from "./.pureform/panda";
import { PREFIX } from "./pureform.codegen";
import pureformConfig from "./pureform.config.ts";

export const pureformPreset = compilePreset(pureformConfig, {
    name: "pureform",
    prefix: PREFIX,
    reset: false,
});

export default defineConfig({
    presets: [basePreset, pandaPreset, typographyPreset(), pureformPreset],
    preflight: true,
    globalCss: {
        "html, body": {
            minHeight: "100dvh",
            backgroundColor: "surface",
            color: "onSurface",
            overflowX: "clip",
        },
        "pre, table": {
            maxWidth: "100%",
            overflowX: "auto",
        },
        "img, video": {
            maxWidth: "100%",
            height: "auto",
        },
    },
    strictPropertyValues: true,
    include: ["./src/**/*.{js,jsx,ts,tsx}"],
    staticCss,
    exclude: [],
    outdir: "./styled-system",
});
