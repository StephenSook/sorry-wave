import * as Sentry from "@sentry/react";

type SentryOptions = NonNullable<Parameters<typeof Sentry.init>[0]>;

const REDACTED = "[redacted]";

/** Event keys that may carry what a person said. Their values are always removed. */
const SPEECH_KEYS = new Set(["transcript", "words", "wordsKept", "partial", "liveWords"]);

/**
 * Text the app is holding right now that must never reach Sentry: the live
 * transcript and each token in it that holds a digit (plates, house numbers).
 */
const sensitive = new Set<string>();

/** Adds the current transcript (and its digit-bearing tokens) to the redaction list. */
export function registerSensitive(text: string): void {
  const trimmed = text.trim();
  if (trimmed.length < 3) return;
  sensitive.add(trimmed);
  for (const token of trimmed.split(/\s+/)) {
    const clean = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (clean.length >= 3 && /\d/.test(clean)) sensitive.add(clean);
  }
}

/** Forgets every registered transcript, for example when a room closes. */
export function clearSensitive(): void {
  sensitive.clear();
}

function scrubString(value: string): string {
  let out = value;
  // Longest first, so a whole sentence goes before the tokens inside it.
  for (const s of [...sensitive].sort((a, b) => b.length - a.length)) {
    if (out.includes(s)) out = out.split(s).join(REDACTED);
  }
  return out;
}

/** Deep copy with speech keys removed and registered text redacted in every string. */
export function scrubValue<T>(value: T, depth = 0): T {
  if (depth > 12) return value;
  if (typeof value === "string") return scrubString(value) as T;
  if (Array.isArray(value)) return value.map((v) => scrubValue(v, depth + 1)) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SPEECH_KEYS.has(k) ? REDACTED : scrubValue(v, depth + 1);
    }
    return out as T;
  }
  return value;
}

/** A streaming socket URL carries a temporary token in its query string. */
function isSocketUrl(value: unknown): boolean {
  return typeof value === "string" && /^wss?:\/\//i.test(value);
}

/**
 * Starts Sentry only when a DSN is set. With no DSN this does nothing and
 * returns false, so local runs and tests send no events.
 */
export function initSentry(
  dsn: string | undefined = import.meta.env.VITE_SENTRY_DSN,
  overrides: Partial<SentryOptions> = {},
): boolean {
  if (!dsn) {
    return false;
  }
  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    release: import.meta.env.VITE_SENTRY_RELEASE || undefined,
    // Conservative start: no user fields and no cookies. Widen once the app needs it.
    dataCollection: { userInfo: false, cookies: false },
    beforeBreadcrumb(breadcrumb) {
      const data = breadcrumb.data as Record<string, unknown> | undefined;
      if (isSocketUrl(data?.url) || isSocketUrl(breadcrumb.message)) return null;
      return scrubValue(breadcrumb);
    },
    beforeSend(event) {
      return scrubValue(event);
    },
    beforeSendSpan(span) {
      return scrubValue(span);
    },
    beforeSendLog(log) {
      return scrubValue(log);
    },
    ...overrides,
  });
  // The trace context in each envelope header carries the root span name, and
  // no beforeSend hook sees it.
  Sentry.getClient()?.on("createDsc", (dsc) => {
    if (dsc.transaction) dsc.transaction = scrubString(dsc.transaction);
  });
  return true;
}
