/// <reference types="vite/client" />
/// <reference types="@pureform-docs/vite/virtual" />

interface ImportMetaEnv {
    readonly VITE_SITE_URL?: string;
}

interface ImportMeta {
    readonly env: ImportMetaEnv;
}
