import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import { OSM_CREDIT, OSM_COPYRIGHT_URL } from "../../../data/attribution";
import score from "../../../data/evals/setB/result.json";
import { Page } from "../../components/Page";
import { PageHeading } from "../../components/PageHeading";
import type { TimingName } from "../../telemetry";

type Summary = FunctionReturnType<typeof api.proof.summary>;
type Timings = FunctionReturnType<typeof api.timings.p50>;

export function ConnectedProofPage() {
  const summary = useQuery(api.proof.summary);
  const timings = useQuery(api.timings.p50);
  return <ProofPage summary={summary} timings={timings} />;
}

/** Each measured step, in the order a telling goes through them. */
const STEP_LABELS: Record<TimingName, string> = {
  "stt.first_partial": "First words on screen",
  "stt.end_of_turn": "Sentence finished",
  "parse.movement": "Movement read",
  "convex.save_account": "Story saved",
  "corner.voice": "Whole telling",
};

function Speed({ timings }: { timings: Timings }) {
  const order = Object.keys(STEP_LABELS) as TimingName[];
  const rows = [...timings].sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  return (
    // data-live: measured in visitors' browsers as they use the page, so no number here is a
    // documented fact; the proof spec leaves this list out of its facts check.
    <ul aria-labelledby="proof-speed" data-live className="space-y-2">
      {rows.map((row) => (
        <li
          key={row.name}
          className="flex flex-wrap items-baseline gap-x-3 border-t border-line pt-2"
        >
          <span className="text-ink">{STEP_LABELS[row.name]}</span>
          {row.p50 === null ? (
            <span className="text-ink-dim">No samples yet</span>
          ) : (
            <>
              <strong className="font-display text-accent tabular-nums">
                {Math.round(row.p50)} ms
              </strong>
              {/* One sample is one try, not a median. */}
              <span className="text-ink-dim tabular-nums">
                {row.n === 1 ? "from 1 try" : `median of ${row.n}`}
              </span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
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

export function ProofPage({
  summary,
  timings,
}: {
  summary: Summary | null | undefined;
  timings?: Timings | null;
}) {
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
      <section aria-labelledby="proof-drawn">
        <h2 id="proof-drawn" className={heading}>
          Drawn right
        </h2>
        <p>
          Drawn right{" "}
          <strong className="font-display text-accent tabular-nums">
            {score.right} of {score.n}
          </strong>{" "}
          real comments ({score.confidence}% interval {(score.lo * 100).toFixed(1)}% to{" "}
          {(score.hi * 100).toFixed(1)}%),{" "}
          <a
            className="underline"
            href="https://github.com/StephenSook/sorry-wave/blob/main/data/evals/setB/items.jsonl"
          >
            set B
          </a>
          , {score.labelStatus}.
        </p>
        <Digest hash={score.sha256} />
        <p className="mt-2 text-sm text-ink-dim">
          Set A (NHTSA CISS) dropped: its public crash files carry no{" "}
          <a
            className="underline"
            href="https://github.com/StephenSook/sorry-wave/blob/main/docs/evals-setA-coverage.md"
          >
            narratives
          </a>
          .
        </p>
      </section>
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
      <section className="max-w-3xl">
        <h2 id="proof-speed" className={heading}>
          Speed
        </h2>
        <p className="mb-4 text-ink-dim">
          Measured in visitors' own browsers, the most recent tries per step. The same timings go to
          Sentry.
        </p>
        {timings ? <Speed timings={timings} /> : <p role="status">Loading...</p>}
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
