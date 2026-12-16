import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import { OSM_CREDIT, OSM_COPYRIGHT_URL } from "../../../data/attribution";
import { Page } from "../../components/Page";
import { PageHeading } from "../../components/PageHeading";

type Summary = FunctionReturnType<typeof api.proof.summary>;

export function ConnectedProofPage() {
  const summary = useQuery(api.proof.summary);
  return <ProofPage summary={summary} />;
}

function Digest({ hash }: { hash: string }) {
  return (
    <p className="mt-2 text-sm text-ink-dim">
      sha256 <code className="break-all select-all">{hash}</code>
    </p>
  );
}

function apiOrigin() {
  if (typeof window === "undefined") return "https://moonlit-salmon-276.convex.site";
  // Vite and the local HTTP actions run on different ports.
  const backend = import.meta.env.VITE_CONVEX_URL;
  if (backend && !window.location.hostname.endsWith(".convex.site")) {
    const url = new URL(backend);
    if (url.port === "3210") url.port = "3211";
    url.hostname = url.hostname.replace(/\.convex\.cloud$/, ".convex.site");
    return url.origin;
  }
  return window.location.origin;
}

const heading = "mb-4 font-display text-lg tracking-[0.15em] text-ink uppercase";

export function ProofPage({ summary }: { summary: Summary | null | undefined }) {
  if (!summary)
    return (
      <Page>
        <PageHeading>Proof</PageHeading>
        <p role="status">
          {summary === null ? "Backend not configured." : "Checking snapshots..."}
        </p>
      </Page>
    );
  const { corners, kernelHash, kernelParity, whatIsReal } = summary;
  const checked = corners.find((c) => c.slug === kernelParity?.slug);
  const paths = [
    "proof",
    "stats",
    ...corners.flatMap(({ slug }) => [`corners/${slug}`, `corners/${slug}/counts`]),
  ];
  const origin = apiOrigin();
  return (
    <Page className="gap-12 text-ink-body">
      <PageHeading>Proof</PageHeading>
      <section>
        <h2 className={heading}>Crash records</h2>
        {!corners.length && <p>No snapshots yet.</p>}
        <ul className="grid gap-x-10 md:grid-cols-2">
          {corners.map((c) => (
            <li
              key={c.slug}
              data-testid={`proof-${c.slug}`}
              className="min-w-0 border-t border-line py-5"
            >
              <h3 className="text-lg font-semibold text-ink">{c.title}</h3>
              <p>{c.city}</p>
              <p className="my-2">
                <strong className="mr-2 font-display text-4xl font-light text-accent tabular-nums">
                  {c.recordsTotal}
                </strong>{" "}
                crashes within {c.radiusM} m
              </p>
              <p className="tabular-nums">
                {c.windowStart} to {c.windowEnd}
              </p>
              <Digest hash={c.snapshotSha256} />
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className={heading}>Kernel parity</h2>
        <p>
          {kernelParity ? (
            <>
              <strong className={kernelParity.matches ? "text-pass" : "text-fail"}>
                {kernelParity.matches ? "Counts match" : "Counts differ"}
              </strong>{" "}
              for the most common movements at {checked?.title}.
            </>
          ) : (
            "Not checked"
          )}
        </p>
        <Digest hash={kernelHash} />
      </section>
      <section className="max-w-3xl">
        <h2 className={heading}>Sources</h2>
        {corners.map((c) => (
          <div key={c.slug} className="space-y-2 border-t border-line py-4">
            <h3 className="font-semibold text-ink">{c.title}</h3>
            <p className="text-ink-dim">
              {c.retrievedAt ? (
                <>
                  Retrieved <time dateTime={c.retrievedAt}>{c.retrievedAt.slice(0, 10)}</time>
                </>
              ) : (
                "Retrieval date unavailable"
              )}
            </p>
            {c.attribution.map((line) => (
              <p key={line}>
                {line === OSM_CREDIT ? (
                  <a className="underline" href={OSM_COPYRIGHT_URL}>
                    {line}
                  </a>
                ) : (
                  line
                )}
              </p>
            ))}
          </div>
        ))}
      </section>
      <section className="max-w-3xl">
        <h2 id="proof-status" className={heading}>
          What is real
        </h2>
        <table aria-labelledby="proof-status" className="w-full text-left">
          <tbody>
            {whatIsReal.map((row) => (
              <tr key={row.status} className="border-t border-line align-top">
                <th scope="row" className="py-3 pr-4 font-semibold text-ink first-letter:uppercase">
                  {row.status}
                </th>
                <td className="py-3">{row.items.join(", ") || "None"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h2 className={heading}>Read-only API</h2>
        <ul className="space-y-3 text-sm">
          {paths.map((path) => (
            <li key={path}>
              <code className="break-all select-all">{`curl ${origin}/api/${path}`}</code>
            </li>
          ))}
        </ul>
      </section>
    </Page>
  );
}
