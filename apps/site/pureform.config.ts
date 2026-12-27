import { materialLayout, materialTypescale } from "@pureform/material";
import { MATERIAL_SHAPES, pureform } from "@pureform/preset";

export default pureform({
    shapes: MATERIAL_SHAPES,
    layout: materialLayout(),
    typography: materialTypescale({
        fonts: {
            mono: {
                families: [
                    "JetBrains Mono",
                    "ui-monospace",
                    "SFMono-Regular",
                    "Menlo",
                ],
                generic: "monospace",
            },
        },
        custom: {
            code: {
                font: "mono",
                fontSize: "0.875rem",
                lineHeight: "1.25rem",
                letterSpacing: "0rem",
                fontWeight: 400,
            },
        },
    }),
});
