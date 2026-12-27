import type { PureformPluginOptions } from "@pureform/bundler";
import type { PandaCodegenOptions } from "@pureform/panda-adapter/codegen";

export const PREFIX = "fg";

export const codegen = {
    target: "panda",
    options: { prefix: PREFIX },
    prune: false,
} satisfies PureformPluginOptions<PandaCodegenOptions>;
