import type { StandardSchemaV1 } from "@standard-schema/spec";

export type { StandardSchemaV1 } from "@standard-schema/spec";

export type StandardSchemaV1PathSegment = StandardSchemaV1.PathSegment;
export type StandardSchemaV1Issue = StandardSchemaV1.Issue;
export type StandardSchemaV1SuccessResult<Output> =
    StandardSchemaV1.SuccessResult<Output>;
export type StandardSchemaV1FailureResult = StandardSchemaV1.FailureResult;
export type StandardSchemaV1Result<Output> = StandardSchemaV1.Result<Output>;
export type StandardSchemaV1Types<
    Input = unknown,
    Output = Input,
> = StandardSchemaV1.Types<Input, Output>;
export type StandardSchemaV1Props<
    Input = unknown,
    Output = Input,
> = StandardSchemaV1.Props<Input, Output>;

export function formatStandardPath(
    path?: ReadonlyArray<PropertyKey | StandardSchemaV1.PathSegment>,
): string {
    if (!path || path.length === 0) {
        return "";
    }
    return path
        .map((segment) => {
            const key =
                typeof segment === "object" && segment !== null
                    ? segment.key
                    : segment;
            const raw = String(key);
            return `/${raw.replace(/~/g, "~0").replace(/\//g, "~1")}`;
        })
        .join("");
}
