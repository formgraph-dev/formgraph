import type { PureformPluginOptions } from "@pureform/bundler";
import type { PandaCodegenOptions } from "@pureform/panda-adapter/codegen";

export const PREFIX = "fg";

export const codegen = {
    target: "panda",
    options: { prefix: PREFIX },
    imports: { allow: ["@pureform-docs/preset"] },
} satisfies PureformPluginOptions<PandaCodegenOptions>;
