export type Health = { kind: "not-configured" } | { kind: "connecting" } | { kind: "ok" };

const WORD: Record<Health["kind"], string> = {
  "not-configured": "not configured",
  connecting: "connecting",
  ok: "live",
};

/** The dot's shape changes with the state, so colour is never the only sign. */
const DOT: Record<Health["kind"], string> = {
  "not-configured": "border border-ink-dim",
  connecting: "rounded-full border border-info",
  ok: "rounded-full bg-pass",
};

const TEXT: Record<Health["kind"], string> = {
  "not-configured": "text-ink-dim",
  connecting: "text-ink-body",
  ok: "text-ink-body",
};

/** A status dot and a word. Screen readers hear "Backend: ok". */
export function HealthStatus({ health }: { health: Health }) {
  return (
    <p
      role="status"
      data-testid="backend-status"
      data-state={health.kind}
      title={health.kind === "not-configured" ? "Set VITE_CONVEX_URL" : undefined}
      className={`inline-flex items-center gap-2.5 font-display text-label uppercase ${TEXT[health.kind]}`}
    >
      <span aria-hidden="true" className={`size-2 shrink-0 ${DOT[health.kind]}`} />
      <span className="sr-only">Backend: </span>
      {WORD[health.kind]}
    </p>
  );
}
