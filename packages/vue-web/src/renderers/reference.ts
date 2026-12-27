import { defineRenderers, type RendererRegistry } from "@formgraph/vue";

import ArrayRenderer from "./ArrayRenderer.vue";
import BooleanFieldRenderer from "./BooleanFieldRenderer.vue";
import ChoiceFieldRenderer from "./ChoiceFieldRenderer.vue";
import ContentRenderer from "./ContentRenderer.vue";
import DateFieldRenderer from "./DateFieldRenderer.vue";
import DynamicGroupRenderer from "./DynamicGroupRenderer.vue";
import GroupRenderer from "./GroupRenderer.vue";
import NumberFieldRenderer from "./NumberFieldRenderer.vue";
import TextFieldRenderer from "./TextFieldRenderer.vue";

export {
    ArrayRenderer,
    BooleanFieldRenderer,
    ChoiceFieldRenderer,
    ContentRenderer,
    DateFieldRenderer,
    DynamicGroupRenderer,
    GroupRenderer,
    NumberFieldRenderer,
    TextFieldRenderer,
};

/**
 * Unstyled, accessible HTML reference renderer set for `@formgraph/vue-web`
 * (`docs/design/11-rendering-and-adapters.md` §4 & §8).
 */
export const referenceRenderers: RendererRegistry = defineRenderers({
    field: {
        text: TextFieldRenderer,
        string: TextFieldRenderer,
        email: TextFieldRenderer,
        url: TextFieldRenderer,
        password: TextFieldRenderer,
        number: NumberFieldRenderer,
        integer: NumberFieldRenderer,
        boolean: BooleanFieldRenderer,
        choice: ChoiceFieldRenderer,
        date: DateFieldRenderer,
        "date-time": DateFieldRenderer,
        time: DateFieldRenderer,
        month: DateFieldRenderer,
        week: DateFieldRenderer,
    },
    group: {
        default: GroupRenderer,
    },
    array: {
        default: ArrayRenderer,
    },
    "dynamic-group": {
        default: DynamicGroupRenderer,
    },
    content: {
        default: ContentRenderer,
    },
});
