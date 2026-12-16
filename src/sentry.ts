import * as Sentry from "@sentry/react";

/**
 * Starts Sentry only when a DSN is set. With no DSN this does nothing and
 * returns false, so local runs and tests send no events.
 */
export function initSentry(dsn: string | undefined = import.meta.env.VITE_SENTRY_DSN): boolean {
  if (!dsn) {
    return false;
  }
  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    release: import.meta.env.VITE_SENTRY_RELEASE || undefined,
    // Conservative start: no user fields and no cookies. Widen once the app needs it.
    dataCollection: { userInfo: false, cookies: false },
  });
  return true;
}
