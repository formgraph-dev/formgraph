import type { Json } from "@formgraph/schema";
import {
    defineRenderers,
    type ArrayRendererProps,
    type ContentRendererProps,
    type DynamicGroupRendererProps,
    type FieldRendererProps,
    type GroupRendererProps,
    type RendererRegistry,
} from "@formgraph/svelte";
import type { Component } from "svelte";

import ArrayRendererSvelte from "./ArrayRenderer.svelte";
import BooleanFieldRendererSvelte from "./BooleanFieldRenderer.svelte";
import ChoiceFieldRendererSvelte from "./ChoiceFieldRenderer.svelte";
import ContentRendererSvelte from "./ContentRenderer.svelte";
import DateFieldRendererSvelte from "./DateFieldRenderer.svelte";
import DynamicGroupRendererSvelte from "./DynamicGroupRenderer.svelte";
import GroupRendererSvelte from "./GroupRenderer.svelte";
import NumberFieldRendererSvelte from "./NumberFieldRenderer.svelte";
import TextFieldRendererSvelte from "./TextFieldRenderer.svelte";

export const ArrayRenderer: Component<ArrayRendererProps> = ArrayRendererSvelte;
export const BooleanFieldRenderer: Component<FieldRendererProps<boolean>> =
    BooleanFieldRendererSvelte;
export const ChoiceFieldRenderer: Component<FieldRendererProps<Json>> =
    ChoiceFieldRendererSvelte;
export const ContentRenderer: Component<ContentRendererProps> =
    ContentRendererSvelte;
export const DateFieldRenderer: Component<FieldRendererProps<string | null>> =
    DateFieldRendererSvelte;
export const DynamicGroupRenderer: Component<DynamicGroupRendererProps> =
    DynamicGroupRendererSvelte;
export const GroupRenderer: Component<GroupRendererProps> = GroupRendererSvelte;
export const NumberFieldRenderer: Component<FieldRendererProps<number | null>> =
    NumberFieldRendererSvelte;
export const TextFieldRenderer: Component<FieldRendererProps<string>> =
    TextFieldRendererSvelte;

/**
 * Unstyled, accessible HTML reference renderer set for `@formgraph/svelte-web`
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
