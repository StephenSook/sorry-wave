import { useState, type ReactNode } from "react";
import { useQuery, useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import { OSM_CREDIT, OSM_COPYRIGHT_URL } from "../../../data/attribution";
import gatewayDev from "../../../data/evals/gateway/dev-result.json";
import gateway from "../../../data/evals/gateway/setB-result.json";
import score from "../../../data/evals/setB/result.json";
import { CornerTitle } from "../../components/CornerName";
import { Page } from "../../components/Page";
import { PageHeading } from "../../components/PageHeading";
import type { TimingName } from "../../telemetry";

/**
 * Checked by convex/publicWords.test.ts: no public function returns a person's words to anyone
 * but their owner, except a judge room's big screen.
 */
export const WORDS_LINE =
  "Nobody's words are ever public. A corner shows only where people went and the month.";

type Summary = FunctionReturnType<typeof api.proof.summary>;
type Timings = FunctionReturnType<typeof api.timings.p50>;

export function ConnectedProofPage() {
  const summary = useQuery(api.proof.summary);
  const timings = useQuery(api.timings.p50);
  const gatewayStatus = useQuery(api.gateway.status);
  return (
    <ProofPage
      summary={summary}
      timings={timings}
      modelLive={gatewayStatus?.on}
      clerk={<CornerClerk />}
      voice={<ConnectedVoiceSpend />}
      texting={<ConnectedTexting />}
      scoring={<ConnectedScoring />}
    />
  );
}

/** Each measured step, in the order a telling goes through them. */
const STEP_LABELS: Record<TimingName, string> = {
  "stt.first_partial": "First words back",
  "stt.end_of_turn": "First sentence finished",
  "parse.movement": "Movement read",
  "convex.save_account": "Save answered",
  "corner.voice": "Whole voice session",
};

function Speed({ timings }: { timings: Timings }) {
  const order = Object.keys(STEP_LABELS) as TimingName[];
  // Only steps with samples get a row; with none at all, one line says so.
  const rows = timings
    .flatMap((row) => (row.p50 === null ? [] : [{ ...row, p50: row.p50 }]))
    .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  if (!rows.length)
    return (
      <p data-live className="text-ink-dim">
        No tellings measured yet.
      </p>
    );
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
          <strong className="font-display text-accent tabular-nums">
            {Math.round(row.p50)} ms
          </strong>
          {/* One sample is one try, not a median. */}
          <span className="text-ink-dim tabular-nums">
            {row.n === 1 ? "from 1 try" : `median of ${row.n}`}
          </span>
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

/**
 * The model street check on set B, item by item against the grammar. `live` is this
 * deployment's switch (gateway.status); while it is unknown, the line says nothing about it.
 */
function ModelCheck({ live }: { live: boolean | undefined }) {
  const t = gateway.disagreement;
  const m = gateway.withModel;
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const time = gatewayDev.latency;
  return (
    <div className="mt-4" data-testid="model-check">
      <p>
        A second reader
        {live === true && (
          <>
            , <strong>on the live site</strong>, where it only marks streets for the person to tap
          </>
        )}
        {live === false && (
          <>
            , <strong>off on the live site</strong>
          </>
        )}
        : {gateway.model} through AssemblyAI&apos;s LLM Gateway, kept only when every word it quotes
        was said. On set B it changed{" "}
        <strong className="font-display tabular-nums">
          {t.changed} of {m.n + m.noneN}
        </strong>{" "}
        answers: {t.fixedFromRefused + t.fixedFromWrong} became right, {t.broke} went from right to
        wrong, and it added {t.falseDrawsAdded} arrows to comments without one clear movement from a
        named street. Drawn right {m.right} of {m.n} ({score.confidence}% interval {pct(m.lo)} to{" "}
        {pct(m.hi)}), against the grammar&apos;s {gateway.grammar.right}. The intervals overlap: too
        few comments to call it better.
      </p>
      <p className="mt-2 text-sm text-ink-dim">
        Labels by Codex and Claude, not by this model. The prompt and every check were settled on
        our own test sentences before any set B answer was read, and set B ran{" "}
        {gateway.runs === 1 ? "once" : `${gateway.runs} times`}.
        {time && (
          <>
            {" "}
            On the dev set, answers took {time.p50Ms} ms at the median and {time.p95Ms} ms at the
            95th percentile, timed from a laptop; {time.overTimeout} of {time.measured} ran past the
            site&apos;s {time.timeoutMs / 1000} s wait, which keeps the grammar&apos;s arrow.
          </>
        )}
      </p>
    </div>
  );
}

export function ProofPage({
  summary,
  timings,
  clerk,
  voice,
  texting,
  scoring,
  modelLive,
}: {
  clerk?: ReactNode;
  voice?: ReactNode;
  texting?: ReactNode;
  scoring?: ReactNode;
  summary: Summary | null | undefined;
  timings?: Timings | null;
  /** Whether this deployment runs the model street check; undefined while unknown. */
  modelLive?: boolean;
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
      <p>{WORDS_LINE}</p>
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
              <h3 className="text-lg font-semibold text-ink">
                <CornerTitle title={c.title} />
              </h3>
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
        <p className="mt-2 text-sm text-ink-dim">
          <a className="underline" href="/stats/report.html">
            The crash report
          </a>{" "}
          splits the Chicago and New York records by movement and year, with intervals, built in R
          from the public snapshots. Georgia shows totals only: its rows are private.
        </p>
      </section>
      <section>
        <h2 className={heading}>Kernel parity</h2>
        <p>
          {kernelParity ? (
            <>
              <strong className={kernelParity.matches ? "text-pass" : "text-fail"}>
                {kernelParity.matches ? "Counts match" : "Counts differ"}
              </strong>{" "}
              for the most common movements at {checked && <CornerTitle title={checked.title} />}.
            </>
          ) : (
            "Not checked"
          )}
        </p>
        <Digest hash={kernelHash} />
      </section>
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
        <p className="mt-2">
          Drew an arrow on{" "}
          <strong className="font-display tabular-nums">
            {score.falseDraws} of {score.noneN}
          </strong>{" "}
          comments without one clear movement from a named street ({score.confidence}% interval{" "}
          {(score.falseLo * 100).toFixed(1)}% to {(score.falseHi * 100).toFixed(1)}%).
        </p>
        <Digest hash={score.sha256} />
        <ModelCheck live={modelLive} />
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
      {scoring}
      <section className="max-w-3xl">
        <h2 className={heading}>Sources</h2>
        {corners.map((c) => (
          <div key={c.slug} className="space-y-2 border-t border-line py-4">
            <h3 className="font-semibold text-ink">
              <CornerTitle title={c.title} />
            </h3>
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
            {clerk && (
              <tr className="border-t border-line">
                <th scope="row" className="py-3 pr-4 font-semibold text-ink">
                  On demand
                </th>
                <td>
                  <a className="underline" href="#clerk">
                    WorkOS clerk (staging)
                  </a>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
      {clerk}
      <section className="max-w-3xl">
        <h2 id="proof-speed" className={heading}>
          Speed
        </h2>
        <p className="mb-4 text-ink-dim">
          Timed in the browsers of people using the site, our own test tellings included, the most
          recent tries per step. The first two count from when the speech service connects; a whole
          voice session covers setup, speaking and shutdown. The same timings go to Sentry.
        </p>
        {timings ? <Speed timings={timings} /> : <p role="status">Loading...</p>}
      </section>
      {voice}
      {texting}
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

type Answers = FunctionReturnType<typeof api.clerk.demoRefusal>;

type Usage = FunctionReturnType<typeof api.speech.usage>;
type Texted = FunctionReturnType<typeof api.photon.proof>;
type ScoringRun = FunctionReturnType<typeof api.mastraEvals.latest>;

function ConnectedTexting() {
  return <Texting counts={useQuery(api.photon.proof)} />;
}

/**
 * Text it instead, by the numbers: how many texts came in, how many voice notes were heard,
 * and how many a YES saved.
 */
export function Texting({ counts }: { counts: Texted | undefined }) {
  if (!counts?.on) return null;
  const n = (x: number) => (x >= counts.cap ? `${counts.cap}+` : String(x));
  // Voice notes are counted among the messages read, so past the cap the count is a floor.
  const heard = counts.messages >= counts.cap ? `${counts.voiceHeard}+` : n(counts.voiceHeard);
  return (
    <section className="max-w-3xl" aria-labelledby="proof-texting">
      <h2 id="proof-texting" className={heading}>
        Text it instead
      </h2>
      <p className="mb-4 text-ink-dim">
        iMessage through Photon. Counts only: no words, no numbers.
      </p>
      <ul data-live className="space-y-2 tabular-nums">
        <li className="border-t border-line pt-2">
          <strong className="font-display text-accent">{n(counts.messages)}</strong> messages in,
          texts and voice notes
        </li>
        <li className="border-t border-line pt-2">
          <strong className="font-display text-accent">{heard}</strong> voice notes heard by
          AssemblyAI
        </li>
        <li className="border-t border-line pt-2">
          <strong className="font-display text-accent">{n(counts.threads)}</strong> threads
        </li>
        <li className="border-t border-line pt-2">
          <strong className="font-display text-accent">{n(counts.saved)}</strong> saved after a YES
          and not taken down
        </li>
      </ul>
    </section>
  );
}

function ConnectedScoring() {
  return <Scoring run={useQuery(api.mastraEvals.latest)} />;
}

/**
 * The newest run of our street and movement scorers, a Mastra workflow on this deployment that
 * scores the generated-speech fixtures once a day (convex/mastraEvalRun.ts).
 */
export function Scoring({ run }: { run: ScoringRun | undefined }) {
  const rows: [keyof NonNullable<ScoringRun>["scores"], string][] = [
    ["legMatch", "on the written approach and exit legs"],
    ["movementMatch", "on the written turn"],
    ["streetResolved", "with every named street found in the transcript"],
  ];
  return (
    <section className="max-w-3xl" aria-labelledby="proof-scoring">
      <h2 id="proof-scoring" className={heading}>
        Scored every day
      </h2>
      <p className="mb-4 text-ink-dim">
        Our street and movement scorers run as a Mastra workflow over the speech fixtures (generated
        speech, not human), once a day on this deployment.
      </p>
      {run === undefined ? (
        <p className="text-ink-dim">Checking</p>
      ) : run === null ? (
        <p data-live className="text-ink-dim">
          No run yet.
        </p>
      ) : (
        <div data-live>
          <ul className="space-y-2 tabular-nums">
            {rows.map(([key, label]) => (
              <li key={key} className="border-t border-line pt-2">
                <strong className="font-display text-accent">
                  {run.scores[key].right} of {run.scores[key].n}
                </strong>{" "}
                {label}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-ink-dim">
            Mastra run <code className="break-all">{run.runId}</code>,{" "}
            <time dateTime={new Date(run.at).toISOString()}>
              {new Date(run.at).toISOString().slice(0, 16).replace("T", " ")} UTC
            </time>
          </p>
        </div>
      )}
      <p className="mt-2 text-sm text-ink-dim">
        The scorers can fail: in{" "}
        <a
          className="underline"
          href="https://github.com/StephenSook/sorry-wave/blob/main/convex/mastraEvals.node.test.ts"
        >
          the tests
        </a>
        , a planted wrong leg, turn or street lowers its own count.
      </p>
    </section>
  );
}

function dollars(microUsd: number) {
  return "$" + (microUsd / 1_000_000).toFixed(2);
}

function ConnectedVoiceSpend() {
  return <VoiceSpend usage={useQuery(api.speech.usage)} />;
}

/**
 * Paid speech in the current day window: streaming sessions, and the worst-case cost of those
 * sessions and of texted voice notes together.
 */
export function VoiceSpend({ usage }: { usage: Usage | undefined }) {
  return (
    <section className="max-w-3xl" aria-labelledby="proof-voice">
      <h2 id="proof-voice" className={heading}>
        Voice spend
      </h2>
      <p className="mb-4 text-ink-dim">
        AssemblyAI streaming, voice notes texted to the line and the model street check, in the
        current one-day window. Each reserves the most it can cost when it starts.
      </p>
      {!usage ? (
        <p role="status">Loading...</p>
      ) : usage.capMicroUsd === null || usage.chargedMicroUsd === null ? (
        <p data-live>Paid voice is off: no daily cap is set.</p>
      ) : (
        <ul data-live className="space-y-2 tabular-nums">
          <li className="border-t border-line pt-2">
            <strong className="font-display text-accent">{usage.sessions}</strong> of{" "}
            {usage.sessionLimit} voice sessions
          </li>
          <li className="border-t border-line pt-2">
            <strong className="font-display text-accent">{dollars(usage.chargedMicroUsd)}</strong>{" "}
            reserved of the {dollars(usage.capMicroUsd)} daily cap
          </li>
        </ul>
      )}
    </section>
  );
}

function CornerClerk() {
  const recent = useQuery(api.clerkData.recent);
  const demo = useAction(api.clerk.demoRefusal);
  const [result, setResult] = useState<Answers | "loading" | "error" | null>(null);
  const agent = recent?.mode === "agent";
  async function check() {
    setResult("loading");
    try {
      setResult(await demo({}));
    } catch {
      setResult("error");
    }
  }
  return (
    <section data-live id="clerk" aria-labelledby="proof-clerk" className="max-w-3xl space-y-4">
      <h2 id="proof-clerk" className={heading}>
        Corner clerk
      </h2>
      {recent?.mode === "agent" ? (
        <p>
          <strong className="text-ink">WorkOS Agent Auth.</strong> The clerk is a WorkOS agent. Each
          run gets its own short-lived agent token, WorkOS checks it for <code>story:scrub</code>,{" "}
          <code>story:publish</code> or <code>story:takedown</code>, and the run then asks WorkOS to
          revoke its session. It runs in the WorkOS staging (test) environment.
        </p>
      ) : recent?.mode === "workos" ? (
        <p>
          <strong className="text-ink">API key, not Agent Auth.</strong> The clerk holds a WorkOS
          organization API key and checks <code>story:scrub</code>, <code>story:publish</code> or{" "}
          <code>story:takedown</code> on every call. It runs in the WorkOS staging (test)
          environment.
        </p>
      ) : recent?.mode === "bypass" ? (
        <p>Test backend: the clerk skips WorkOS and its answers are simulated.</p>
      ) : recent?.mode === "off" ? (
        <p>The clerk is off, so saved stories stay pending.</p>
      ) : null}
      <button
        type="button"
        className="min-h-11 cursor-pointer rounded-full border border-accent px-5 font-semibold text-accent disabled:opacity-60"
        onClick={() => void check()}
        disabled={result === "loading"}
      >
        {result === "loading" ? "Checking..." : agent ? "Try a revoked agent" : "Try a revoked key"}
      </button>
      {result === "error" && <p role="alert">Could not check the keys. Try again in a minute.</p>}
      {result && typeof result === "object" && (
        <div role="status" className="space-y-2">
          {result.testBackend && <p>Simulated answers (test backend)</p>}
          {(["revoked", "scoped"] as const).map((name) => (
            <p key={name} className="break-words">
              <strong className="capitalize">{name}</strong>{" "}
              <code>
                {result[name].status} {JSON.stringify(result[name].body)}
              </code>{" "}
              <span className="text-ink-dim">{result[name].validation}</span>
            </p>
          ))}
        </div>
      )}
      <code className="block break-all text-sm select-all">{`curl -s -X POST ${apiOrigin()}/api/clerk/publish -H "Authorization: Bearer not-a-key"`}</code>
      {recent?.pending && <p>Clerk: pending</p>}
      {recent &&
        (recent.events.length ? (
          <ol aria-label="Latest clerk events">
            {recent.events.map(({ action, outcome }, i) => (
              <li
                key={i}
                className="flex flex-wrap items-baseline gap-x-3 border-t border-line py-2 text-sm"
              >
                <code className="text-ink">{action}</code>
                <span>{outcome}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p>No clerk events yet.</p>
        ))}
    </section>
  );
}
