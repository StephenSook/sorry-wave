/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Convex client URL. `convex dev` writes it to .env.local. */
  readonly VITE_CONVEX_URL?: string;
  /** Sentry DSN. When unset, Sentry stays off. */
  readonly VITE_SENTRY_DSN?: string;
  /** Optional release name sent with Sentry events. */
  readonly VITE_SENTRY_RELEASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
