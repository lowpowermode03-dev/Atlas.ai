/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_API_SAME_ORIGIN?: string;
  readonly PROD: boolean;
  readonly DEV: boolean;
}
interface ImportMeta { readonly env: ImportMetaEnv }
