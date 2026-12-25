// Minimal Standard Schema v1 interface (https://standardschema.dev) so @formgraph/contract
// stays dependency-free while remaining interoperable with Zod, Valibot, ArkType, etc.

export interface StandardSchemaV1PathSegment {
    readonly key: PropertyKey;
}

export interface StandardSchemaV1Issue {
    readonly message: string;
    readonly path?: ReadonlyArray<PropertyKey | StandardSchemaV1PathSegment>;
}

export interface StandardSchemaV1SuccessResult<Output> {
    readonly value: Output;
    readonly issues?: undefined;
}

export interface StandardSchemaV1FailureResult {
    readonly issues: ReadonlyArray<StandardSchemaV1Issue>;
}

export type StandardSchemaV1Result<Output> =
    | StandardSchemaV1SuccessResult<Output>
    | StandardSchemaV1FailureResult;

export interface StandardSchemaV1Types<Input = unknown, Output = Input> {
    readonly input: Input;
    readonly output: Output;
}

export interface StandardSchemaV1Props<Input = unknown, Output = Input> {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
        value: unknown,
    ) =>
        | StandardSchemaV1Result<Output>
        | Promise<StandardSchemaV1Result<Output>>;
    readonly types?: StandardSchemaV1Types<Input, Output> | undefined;
}

export interface StandardSchemaV1<Input = unknown, Output = Input> {
    readonly "~standard": StandardSchemaV1Props<Input, Output>;
}

export function formatStandardPath(
    path?: ReadonlyArray<PropertyKey | StandardSchemaV1PathSegment>,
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
