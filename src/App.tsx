import type { ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { HealthStatus } from "./HealthStatus";

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Sorry Wave</h1>
      {children}
    </main>
  );
}

/** Live backend status from the Convex `health.status` query. */
export function ConnectedApp() {
  const status = useQuery(api.health.status);
  return (
    <Shell>
      <HealthStatus health={status?.ok ? { kind: "ok" } : { kind: "connecting" }} />
    </Shell>
  );
}

/** Shown when the build has no Convex URL, instead of crashing. */
export function UnconfiguredApp() {
  return (
    <Shell>
      <HealthStatus health={{ kind: "not-configured" }} />
    </Shell>
  );
}
