export type Health = { kind: "not-configured" } | { kind: "connecting" } | { kind: "ok" };

const LABELS: Record<Health["kind"], string> = {
  "not-configured": "Backend: not configured (set VITE_CONVEX_URL)",
  connecting: "Backend: connecting",
  ok: "Backend: ok",
};

const DOT: Record<Health["kind"], string> = {
  "not-configured": "bg-amber-500",
  connecting: "bg-stone-400",
  ok: "bg-emerald-600",
};

export function HealthStatus({ health }: { health: Health }) {
  return (
    <p
      role="status"
      data-testid="backend-status"
      data-state={health.kind}
      className="flex items-center gap-2 text-sm text-stone-700"
    >
      <span aria-hidden="true" className={`size-2 rounded-full ${DOT[health.kind]}`} />
      {LABELS[health.kind]}
    </p>
  );
}
