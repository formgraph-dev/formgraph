import { type Readable, trackRead } from "@formgraph/engine/interop";
import type { FormSchema } from "@formgraph/schema";

import type { BuilderStore } from "./store";
import type { SchemaNotice } from "./types";
import { deepEqual, isPlainObject, isValidBuilderNodeList } from "./utils";

export type SchemaTextBridgeTarget = Pick<
    BuilderStore<any>,
    "schema" | "replaceSchema"
>;

export interface SchemaTextBridgeOptions {
    readonly indent?: number;
    readonly trailingNewline?: boolean;
}

export interface SchemaTextBridge {
    readonly text: Readable<string>;
    readonly parseError: Readable<string | null>;
    readonly parseNotice: Readable<SchemaNotice | null>;
    setText(nextText: string): boolean;
    format(): void;
    sync(): void;
    dispose(): void;
}

function createBridgeSlice<T>(initial: T) {
    let value = initial;
    const listeners = new Set<() => void>();
    const readable: Readable<T> = {
        get() {
            trackRead(readable);
            return value;
        },
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
    };
    return {
        readable,
        get: () => value,
        set(next: T) {
            if (Object.is(value, next)) return;
            value = next;
            for (const listener of listeners) {
                listener();
            }
        },
    };
}

export function createSchemaTextBridge(
    store: SchemaTextBridgeTarget,
    options?: SchemaTextBridgeOptions,
): SchemaTextBridge {
    const indent = options?.indent ?? 2;
    const suffix = options?.trailingNewline ? "\n" : "";
    const serialize = (schema: FormSchema) =>
        `${JSON.stringify(schema, null, indent)}${suffix}`;

    const textSlice = createBridgeSlice<string>(serialize(store.schema.get()));
    const parseErrorSlice = createBridgeSlice<string | null>(null);
    const parseNoticeSlice = createBridgeSlice<SchemaNotice | null>(null);

    let applyingFromText = false;

    const unsubscribe = store.schema.subscribe(() => {
        if (applyingFromText) return;
        textSlice.set(serialize(store.schema.get()));
        parseErrorSlice.set(null);
        parseNoticeSlice.set(null);
    });

    return {
        text: textSlice.readable,
        parseError: parseErrorSlice.readable,
        parseNotice: parseNoticeSlice.readable,

        setText(nextText: string): boolean {
            textSlice.set(nextText);
            let parsed: unknown;
            try {
                parsed = JSON.parse(nextText);
            } catch (err) {
                const msg =
                    err instanceof Error ? err.message : "Invalid JSON syntax";
                parseErrorSlice.set(msg);
                parseNoticeSlice.set({
                    id: `parse:${msg}`,
                    severity: "error",
                    code: "JSON",
                    message: msg,
                    nodePath: null,
                    nodePathKey: null,
                });
                return false;
            }
            if (!isPlainObject(parsed)) {
                const msg = "Schema JSON root must be an object";
                parseErrorSlice.set(msg);
                parseNoticeSlice.set({
                    id: `parse:${msg}`,
                    severity: "error",
                    code: "JSON",
                    message: msg,
                    nodePath: null,
                    nodePathKey: null,
                });
                return false;
            }
            if (!isValidBuilderNodeList(parsed["nodes"])) {
                const msg =
                    "Schema nodes must be an array of valid node objects";
                parseErrorSlice.set(msg);
                parseNoticeSlice.set({
                    id: `parse:${msg}`,
                    severity: "error",
                    code: "JSON",
                    message: msg,
                    nodePath: null,
                    nodePathKey: null,
                });
                return false;
            }

            parseErrorSlice.set(null);
            parseNoticeSlice.set(null);
            applyingFromText = true;
            try {
                const res = store.replaceSchema(
                    parsed as unknown as FormSchema,
                );
                if (res.ok) {
                    const committed = store.schema.get();
                    if (
                        committed !== (parsed as unknown as FormSchema) &&
                        !deepEqual(committed, parsed)
                    ) {
                        textSlice.set(serialize(committed));
                    }
                }
                return res.ok;
            } finally {
                applyingFromText = false;
            }
        },

        format(): void {
            if (parseErrorSlice.get() !== null) return;
            let parsed: unknown;
            try {
                parsed = JSON.parse(textSlice.get());
            } catch {
                return;
            }
            textSlice.set(`${JSON.stringify(parsed, null, indent)}${suffix}`);
            parseErrorSlice.set(null);
            parseNoticeSlice.set(null);
        },

        sync(): void {
            textSlice.set(serialize(store.schema.get()));
            parseErrorSlice.set(null);
            parseNoticeSlice.set(null);
        },

        dispose(): void {
            unsubscribe();
        },
    };
}
