import { dynamic } from "@solidjs/web";

/**
 * Static intrinsic HTML element components created via Solid 2's
 * `dynamic(() => tag, { static: true })`.
 *
 * Works identically on client DOM (`render`) and SSR (`renderToString`)
 * with fine-grained getter reactivity and zero JSX compiler dependency.
 */
export const Div = dynamic(() => "div", { static: true });
export const Span = dynamic(() => "span", { static: true });
export const P = dynamic(() => "p", { static: true });
export const Label = dynamic(() => "label", { static: true });
export const Input = dynamic(() => "input", { static: true });
export const Textarea = dynamic(() => "textarea", { static: true });
export const Select = dynamic(() => "select", { static: true });
export const Option = dynamic(() => "option", { static: true });
export const Fieldset = dynamic(() => "fieldset", { static: true });
export const Legend = dynamic(() => "legend", { static: true });
export const Button = dynamic(() => "button", { static: true });
export const Output = dynamic(() => "output", { static: true });
export const Code = dynamic(() => "code", { static: true });
export const Strong = dynamic(() => "strong", { static: true });
export const Small = dynamic(() => "small", { static: true });
export const Hr = dynamic(() => "hr", { static: true });
export const H3 = dynamic(() => "h3", { static: true });
export const Aside = dynamic(() => "aside", { static: true });
