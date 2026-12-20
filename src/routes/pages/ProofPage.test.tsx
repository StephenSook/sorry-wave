import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectedApp } from "../../App";
import { api } from "../../../convex/_generated/api";
import { getFunctionName, type FunctionReturnType } from "convex/server";
import compare from "../../../data/evals/gateway/candidates/assemblyai-gemma-4-31b/compare.json";
import gemmaDev from "../../../data/evals/gateway/candidates/assemblyai-gemma-4-31b/dev-result.json";
import gemma from "../../../data/evals/gateway/candidates/assemblyai-gemma-4-31b/setB-result.json";
import gatewayDev from "../../../data/evals/gateway/dev-result.json";
import gateway from "../../../data/evals/gateway/setB-result.json";
import setBManifest from "../../../data/evals/setB/manifest.json";
import beforeTuning from "../../../data/evals/setB/before-tuning.json";
import result from "../../../data/evals/setB/result.json";
import heldOutManifest from "../../../data/evals/setB2/manifest.json";
import heldOut from "../../../data/evals/setB2/result.json";
import manifest from "../../../data/snapshots/chi-halsted-roosevelt/manifest.json";
import { KERNEL_SHA256 } from "../../kernel/artifact";
import { ALLOWED } from "../../telemetry";
import { navigate, settle } from "../history";
import { CONFIRM_LINE, ProofPage, Scoring, Texting, VoiceSpend } from "./ProofPage";

const { useQuery, demo } = vi.hoisted(() => ({ useQuery: vi.fn(), demo: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery, useAction: () => demo }));

afterEach(() => vi.unstubAllEnvs());

// Test data for the view. A distinctive credit and table item must come from the query.
const slug = "chi-halsted-roosevelt";
const summary: FunctionReturnType<typeof api.proof.summary> = {
  corners: [
    {
      slug,
      title: "Halsted St x Roosevelt Rd",
      city: "Chicago, IL",
      radiusM: manifest.radius_m,
      recordsTotal: manifest.row_count,
      windowStart: manifest.window_start,
      windowEnd: manifest.window_end,
      snapshotSha256: manifest.sha256,
      retrievedAt: manifest.retrieved_at,
      refreshed: true,
      checkedAt: null,
      changedAt: null,
      failureReason: null,
      attribution: ["Test credit"],
    },
  ],
  kernelHash: KERNEL_SHA256,
  kernelParity: { slug, matches: true },
  whatIsReal: [{ status: "real", items: ["Test capability"] }],
};

// Test data: one step has samples, the rest have none yet.
const timings: FunctionReturnType<typeof api.timings.p50> = ALLOWED.timings.map((name) =>
  name === "stt.first_partial" ? { name, n: 37, p50: 411.6 } : { name, n: 0, p50: null },
);

it("renders the live proof query and copyable API commands at /proof", async () => {
  vi.stubEnv("VITE_CONVEX_URL", "http://127.0.0.1:3210");
  window.history.replaceState(null, "", "/proof");
  useQuery.mockImplementation((ref) => {
    const name = getFunctionName(ref);
    return name === "proof:summary"
      ? summary
      : name === "timings:p50"
        ? timings
        : name === "clerkData:recent"
          ? undefined
          : name === "mastraEvals:latest"
            ? null
            : { ok: true };
  });
  render(<ConnectedApp />);
  // The page is its own chunk: the heading and loading line show while it downloads.
  expect(screen.getByRole("heading", { level: 1, name: "Proof" })).toBeVisible();
  expect(await screen.findByRole("heading", { name: "Scored every day" })).toBeInTheDocument();
  const queried = useQuery.mock.calls.map(([ref]) => getFunctionName(ref));
  expect(queried).toContain("proof:summary");
  expect(queried).toContain("timings:p50");
  expect(queried).toContain("gateway:status");
  expect(queried).toContain("mastraEvals:latest");
  expect(queried).toContain("photon:proof");
  const main = screen.getByRole("main");
  for (const value of [
    manifest.row_count,
    `${manifest.radius_m} m`,
    manifest.window_start,
    manifest.window_end,
    manifest.sha256,
    manifest.retrieved_at.slice(0, 10),
    "Test credit",
    KERNEL_SHA256,
    "Kernel parity",
    "Counts match",
    "First words back",
    "412 ms",
    "median of 37",
    "Nobody's words are ever public. A corner shows only where people went and the month.",
    "No story is saved until you confirm it: the page shows the arrow, and the text line says the street and turn and waits for YES.",
  ]) {
    expect(main).toHaveTextContent(String(value));
  }
  expect(within(main).getByRole("table", { name: "What is real" })).toHaveTextContent(
    "Test capability",
  );
  for (const path of ["proof", "stats", `corners/${slug}`, `corners/${slug}/counts`]) {
    expect(screen.getByText(`curl http://127.0.0.1:3211/api/${path}`)).toBeVisible();
  }
});

it("distinguishes a failed parity check from no check and no snapshots", () => {
  const view = render(
    <ProofPage summary={{ ...summary, kernelParity: { slug, matches: false } }} />,
  );
  const parity = () => screen.getByRole("heading", { name: "Kernel parity" }).closest("section")!;
  expect(within(parity()).getByText("Counts differ")).toBeVisible();
  view.rerender(<ProofPage summary={{ ...summary, corners: [], kernelParity: null }} />);
  expect(screen.getByText("No snapshots yet.")).toBeVisible();
  expect(within(parity()).getByText("Not checked")).toBeVisible();
});

it("lists only steps with samples, each with its median from the browsers that ran them", () => {
  const view = render(<ProofPage summary={summary} timings={timings} />);
  const speed = screen.getByRole("list", { name: "Speed" });
  // Live readings: the proof spec's documented-numbers check leaves this list out.
  expect(speed).toHaveAttribute("data-live");
  expect(within(speed).getAllByRole("listitem")).toHaveLength(1);
  expect(within(speed).getByText("First words back").closest("li")).toHaveTextContent(
    "First words back412 msmedian of 37",
  );
  expect(screen.queryByText("No tellings measured yet.")).toBeNull();
  expect(screen.getByText(/our own test tellings included/i)).toHaveTextContent(/Sentry/);
  // While the query loads, nothing claims there are no samples.
  view.rerender(<ProofPage summary={summary} timings={undefined} />);
  expect(screen.queryByText("No tellings measured yet.")).toBeNull();
});

it("says in one line when no telling has been measured", () => {
  const empty = ALLOWED.timings.map((name) => ({ name, n: 0, p50: null }));
  render(<ProofPage summary={summary} timings={empty} />);
  expect(screen.getByText("No tellings measured yet.")).toHaveAttribute("data-live");
  expect(screen.queryByRole("list", { name: "Speed" })).toBeNull();
});

it("shows a step with one sample as one try, never as a median", () => {
  // Test data: one step with a single sample.
  const one: FunctionReturnType<typeof api.timings.p50> = ALLOWED.timings.map((name) =>
    name === "corner.voice" ? { name, n: 1, p50: 2480.4 } : { name, n: 0, p50: null },
  );
  render(<ProofPage summary={summary} timings={one} />);
  const speed = screen.getByRole("list", { name: "Speed" });
  const row = within(speed).getByText("Whole voice session").closest("li");
  // Past a second, a time reads in seconds.
  expect(row).toHaveTextContent("Whole voice session2.5 sfrom 1 try");
  expect(speed).not.toHaveTextContent(/median of 1\b/);
});

it("leads with held-out set B2, then shows set B as the comments the grammar was tuned on", () => {
  render(<ProofPage summary={summary} />);
  const section = screen.getByRole("region", { name: "Drawn right" });
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const since = (now: number, before: number) =>
    now > before ? "up from" : now < before ? "down from" : "the same as";
  const b = heldOut.before;
  expect(section).toHaveTextContent(
    `Drawn right ${heldOut.right} of ${heldOut.n} real comments (${heldOut.confidence}% interval ${pct(heldOut.lo)} to ${pct(heldOut.hi)}), set B2, which we never used to tune the grammar. Before tuning it drew ${b.right} of ${b.n} right; each grammar scored it once. ${sentence(heldOut.labelStatus)}.`,
  );
  expect(section).toHaveTextContent(
    `Drew an arrow on ${heldOut.falseDraws} of ${heldOut.noneN} comments without one clear movement from a named street (${heldOut.confidence}% interval ${pct(heldOut.falseLo)} to ${pct(heldOut.falseHi)}), ${since(heldOut.falseDraws, b.falseDraws)} ${b.falseDraws} before tuning.`,
  );
  expect(section).toHaveTextContent(`sha256 ${heldOut.sha256}`);
  expect(within(section).getByRole("link", { name: "set B2" })).toHaveAttribute(
    "href",
    "https://github.com/StephenSook/sorry-wave/blob/main/data/evals/setB2/items.jsonl",
  );
  // Set B, in its own part after the held-out score, says it measures the tuning.
  const tuned = within(section).getByRole("heading", {
    level: 3,
    name: "The comments we tuned the grammar on",
  });
  const text = section.textContent!;
  expect(text.indexOf("set B2")).toBeLessThan(text.indexOf(tuned.textContent!));
  expect(section).toHaveTextContent(
    `Drawn right ${result.right} of ${result.n} real comments (${result.confidence}% interval ${pct(result.lo)} to ${pct(result.hi)}), set B, ${since(result.right, beforeTuning.right)} ${beforeTuning.right} before tuning, and an arrow on ${result.falseDraws} of ${result.noneN} comments without one clear movement, ${since(result.falseDraws, beforeTuning.falseDraws)} ${beforeTuning.falseDraws}. We changed the grammar while reading these comments, so they show the tuning, not how it reads new ones. ${sentence(result.labelStatus)}.`,
  );
  expect(section).toHaveTextContent(`sha256 ${result.sha256}`);
  expect(within(section).getByRole("link", { name: "set B" })).toHaveAttribute(
    "href",
    "https://github.com/StephenSook/sorry-wave/blob/main/data/evals/setB/items.jsonl",
  );
  expect(section).toHaveTextContent(
    "Set A (NHTSA CISS) dropped: its public crash files carry no narratives.",
  );
});

describe("each corner's count says when it was on file and how fresh it is", () => {
  // Fixture times, not clock readings. The page judges freshness against its load time.
  const CHECK = "2026-12-15T10:37:05Z";
  const card = () => screen.getByTestId(`proof-${slug}`);
  const show = (corner: Partial<(typeof summary.corners)[number]>, nowIso: string) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(nowIso));
    render(<ProofPage summary={{ ...summary, corners: [{ ...summary.corners[0], ...corner }] }} />);
    vi.useRealTimers();
  };

  it("checked in the last 48 hours: the window's end and the check day", () => {
    // A check after the bake: the later of the two dates the count.
    show({ checkedAt: "2026-12-16T10:37:05Z" }, "2026-12-17T09:00:00Z");
    expect(card()).toHaveTextContent(`crashes within 40 m, on file as of 2026-12-16`);
    expect(screen.getByTestId(`fresh-${slug}`)).toHaveTextContent(
      `Crash records through ${manifest.window_end}. Checked 2026-12-16.`,
    );
    expect(screen.getByRole("list", { name: "At a glance" })).toHaveTextContent(
      "crash records at 1 corner as of 2026-12-16",
    );
  });

  it("the total carries the oldest corner's day, never a fresher corner's", () => {
    const [base] = summary.corners;
    const georgia = { ...base, slug: "ga-chastain-frey" as const, refreshed: false };
    const checked = { ...base, checkedAt: "2026-12-18T10:37:05Z" };
    render(<ProofPage summary={{ ...summary, corners: [checked, georgia] }} />);
    const glance = screen.getByRole("list", { name: "At a glance" });
    expect(glance).toHaveTextContent("crash records at 2 corners as of 2026-12-16");
    expect(glance).not.toHaveTextContent("2026-12-18");
    expect(card()).toHaveTextContent("on file as of 2026-12-18");
  });

  it("older: not updated since the later of the bake and the check, with the source's reason", () => {
    const reason = "The city's data site asked us to slow down.";
    show({ checkedAt: CHECK, failureReason: reason }, "2026-12-18T11:00:00Z");
    // The bake (2026-12-16) is newer than this check, so it dates the count.
    expect(screen.getByTestId(`fresh-${slug}`)).toHaveTextContent(
      `Not updated since 2026-12-16. ${reason}`,
    );
  });

  it("Georgia: its own dates and updated by hand, never stale", () => {
    show({ refreshed: false }, "2026-12-19T00:00:00Z");
    expect(screen.getByTestId(`fresh-${slug}`)).toHaveTextContent(
      `Georgia DOT crash data through ${manifest.window_end}, downloaded ${manifest.retrieved_at.slice(0, 10)}. Updated by hand.`,
    );
    expect(card()).toHaveTextContent(`on file as of ${manifest.retrieved_at.slice(0, 10)}`);
  });
});

it("dates each source by its download and, where the city is checked daily, its last check", () => {
  const day = manifest.retrieved_at.slice(0, 10);
  const source = () =>
    within(screen.getByRole("heading", { name: "Sources" }).closest("section")!).getByText(
      /^Retrieved/,
    );
  const { rerender } = render(<ProofPage summary={summary} />);
  expect(source().textContent).toBe(`Retrieved ${day}`);
  const corners = [{ ...summary.corners[0]!, checkedAt: "2026-12-20T10:37:38Z" }];
  rerender(<ProofPage summary={{ ...summary, corners }} />);
  expect(source().textContent).toBe(`Retrieved ${day}, last checked for new records 2026-12-20`);
});

it("links the crash records to the R crash report", () => {
  render(<ProofPage summary={summary} />);
  const link = screen.getByRole("link", { name: "The crash report" });
  expect(link).toHaveAttribute("href", "/stats/report.html");
  expect(link.closest("p")).toHaveTextContent(
    "The crash report splits the Chicago and New York records by movement and year, with intervals, built in R from the public snapshots. Georgia shows totals only: its rows are private.",
  );
});

it.each([
  [true, ", on the live site, where it only marks streets for the person to tap"],
  [false, ", off on the live site"],
  [undefined, ""],
])("says whether the live site runs the model check (switch %s)", (live, status) => {
  render(<ProofPage summary={summary} modelLive={live} />);
  const block = screen.getByTestId("model-check");
  expect(block).toHaveTextContent(
    `A second reader${status}: ${gateway.model} through AssemblyAI's LLM Gateway`,
  );
  if (live !== true) expect(block).not.toHaveTextContent("on the live site,");
  if (live !== false) expect(block).not.toHaveTextContent("off on the live site");
});

it("shows the model check against the grammar on set B", () => {
  render(<ProofPage summary={summary} modelLive={false} />);
  const block = screen.getByTestId("model-check");
  const t = gateway.disagreement;
  const m = gateway.withModel;
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  expect(block).toHaveTextContent(
    `A second reader, off on the live site: ${gateway.model} through AssemblyAI's LLM Gateway, kept only when every word it quotes was said.`,
  );
  expect(block).toHaveTextContent(
    `changed ${t.changed} of ${m.n + m.noneN} answers: ${t.fixedFromRefused + t.fixedFromWrong} became right, ${t.broke} went from right to wrong, and it added ${t.falseDrawsAdded} ${t.falseDrawsAdded === 1 ? "arrow" : "arrows"} to comments without one clear movement from a named street.`,
  );
  expect(block).toHaveTextContent(
    `Drawn right ${m.right} of ${m.n} (${result.confidence}% interval ${pct(m.lo)} to ${pct(m.hi)}), against the grammar's ${gateway.grammar.right}.`,
  );
  // The overlap sentence must stay true: the model's interval starts below the grammar's top.
  expect(m.lo).toBeLessThan(gateway.grammar.hi);
  // The labellers named on the page are the ones the set B manifest records.
  expect(block).toHaveTextContent("Labels by Codex and Claude, not by this model.");
  expect(setBManifest.passes.first).toMatch(/^Codex\b/);
  expect(setBManifest.passes.second).toMatch(/^Claude\b/);
  expect(gateway.model).not.toMatch(/codex|gpt|claude/i);
  expect(block).toHaveTextContent(
    `The prompt and every check were settled on our own test sentences before any set B answer was read, and set B ran ${gateway.runs === 1 ? "once" : `${gateway.runs} times`}.`,
  );
});

it("shows the model tested against the live one, and why the live one stays", () => {
  render(<ProofPage summary={summary} modelLive />);
  expect(screen.getByTestId("model-check")).toHaveTextContent(
    `We also tested Gemma 4 31B (${gemma.model}) through the same Gateway, with the rule for a switch fixed before the run: nothing may get worse. Set B, drawn right: ${gateway.withModel.right} of ${gateway.withModel.n} with the live model, ${gemma.withModel.right} with Gemma. So the live model stays. Gemma was faster: ${gemmaDev.latency.p50Ms} ms at the median on the dev set, against ${gatewayDev.latency.p50Ms} ms.`,
  );
  // Each claim in those words, held to the recorded comparison.
  expect(compare).toMatchObject({ live: gateway.model, candidate: gemma.model, switch: false });
  expect(gemma.model).toMatch(/gemma-4-31b/);
  expect(gemma.withModel.n).toBe(gateway.withModel.n);
  expect(gemma.withModel.right).toBeLessThan(gateway.withModel.right);
  expect(gemmaDev.latency.p50Ms).toBeLessThan(gatewayDev.latency.p50Ms);
});

it("shows live clerk events and requests fresh answers on each click", async () => {
  vi.stubEnv("VITE_CONVEX_URL", "http://127.0.0.1:3210");
  window.history.replaceState(null, "", "/proof");
  // Test data for the proof view only.
  const recent = {
    mode: "workos",
    pending: true,
    events: [{ action: "story.scrubbed", outcome: "sent" }],
  };
  useQuery.mockImplementation((ref) => {
    const name = getFunctionName(ref);
    return name === "proof:summary"
      ? summary
      : name === "clerkData:recent"
        ? recent
        : name === "timings:p50"
          ? timings
          : name === "mastraEvals:latest"
            ? null
            : { ok: true };
  });
  demo
    .mockResolvedValueOnce({
      testBackend: true,
      revoked: { status: 403, body: { error: "clerk_key_revoked" }, validation: "invalid" },
      scoped: {
        status: 403,
        body: { error: "missing story:publish" },
        validation: "valid, missing story:publish",
      },
    })
    .mockRejectedValueOnce(new Error("test limit"));
  render(<ConnectedApp />);
  const section = screen.getByRole("region", { name: "Corner clerk" });
  expect(section).toHaveAttribute("data-live");
  expect(section).toHaveTextContent("API key, not Agent Auth");
  expect(section).toHaveTextContent("It runs in the WorkOS staging (test) environment.");
  expect(section).toHaveTextContent("Clerk: pending");
  expect(section).toHaveTextContent("story.scrubbed");
  expect(section).toHaveTextContent("sent");
  expect(section.querySelector("time")).toBeNull();
  expect(section).toHaveTextContent("checks story:scrub, story:publish or story:takedown");
  expect(section).toHaveTextContent(
    'curl -s -X POST http://127.0.0.1:3211/api/clerk/publish -H "Authorization: Bearer not-a-key"',
  );
  const button = within(section).getByRole("button", { name: "Try a revoked key" });
  expect(demo).not.toHaveBeenCalled();
  fireEvent.click(button);
  await within(section).findByText(/test backend/);
  expect(section).toHaveTextContent(/403.*clerk_key_revoked.*invalid/);
  expect(section).toHaveTextContent(/403.*missing story:publish.*valid, missing story:publish/);
  fireEvent.click(button);
  await within(section).findByRole("alert");
  expect(demo).toHaveBeenCalledTimes(2);
  expect(section).not.toHaveTextContent("clerk_key_revoked");
});

it.each([
  ["workos", "API key, not Agent Auth."],
  ["agent", "WorkOS Agent Auth."],
  ["bypass", "Test backend: the clerk skips WorkOS and its answers are simulated."],
  ["off", "The clerk is off, so saved stories stay pending."],
])("describes the clerk's %s mode and no other", (mode, line) => {
  vi.stubEnv("VITE_CONVEX_URL", "http://127.0.0.1:3210");
  window.history.replaceState(null, "", "/proof");
  // Test data for the proof view only.
  const recent = { mode, pending: false, events: [] };
  useQuery.mockImplementation((ref) => {
    const name = getFunctionName(ref);
    return name === "proof:summary"
      ? summary
      : name === "clerkData:recent"
        ? recent
        : name === "timings:p50"
          ? timings
          : name === "mastraEvals:latest"
            ? null
            : { ok: true };
  });
  render(<ConnectedApp />);
  const section = screen.getByRole("region", { name: "Corner clerk" });
  const lines = [
    "API key, not Agent Auth.",
    "WorkOS Agent Auth.",
    "Test backend: the clerk skips WorkOS",
    "The clerk is off",
  ];
  for (const other of lines)
    if (!line.startsWith(other)) expect(section).not.toHaveTextContent(other);
  expect(section).toHaveTextContent(line);
});

it("names Agent Auth only when the server runs the clerk as an agent", async () => {
  vi.stubEnv("VITE_CONVEX_URL", "http://127.0.0.1:3210");
  window.history.replaceState(null, "", "/proof");
  // Test data for the proof view only.
  const recent = { mode: "agent", pending: false, events: [] };
  useQuery.mockImplementation((ref) => {
    const name = getFunctionName(ref);
    return name === "proof:summary"
      ? summary
      : name === "clerkData:recent"
        ? recent
        : name === "timings:p50"
          ? timings
          : name === "mastraEvals:latest"
            ? null
            : { ok: true };
  });
  demo.mockResolvedValueOnce({
    testBackend: false,
    revoked: {
      status: 403,
      body: { error: "session_revoked" },
      validation: "valid until revoked, then invalid, session_revoked",
    },
    scoped: {
      status: 403,
      body: { error: "missing story:publish" },
      validation: "valid, missing story:publish",
    },
  });
  render(<ConnectedApp />);
  const section = screen.getByRole("region", { name: "Corner clerk" });
  expect(section).toHaveTextContent("WorkOS Agent Auth.");
  expect(section).not.toHaveTextContent("API key");
  expect(section).toHaveTextContent("It runs in the WorkOS staging (test) environment.");
  fireEvent.click(within(section).getByRole("button", { name: "Try a revoked agent" }));
  await within(section).findByText("valid until revoked, then invalid, session_revoked");
  expect(section).toHaveTextContent(/403.*session_revoked.*valid until revoked/);
  expect(section).not.toHaveTextContent(/test backend/);
});

it("shows voice sessions and their worst-case charge against the daily cap", () => {
  const view = render(<VoiceSpend usage={undefined} />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading...");
  view.rerender(
    <VoiceSpend
      usage={{ sessions: 3, sessionLimit: 300, chargedMicroUsd: 126_000, capMicroUsd: 20_000_000 }}
    />,
  );
  const section = screen.getByRole("region", { name: "Voice spend" });
  const list = within(section).getByRole("list");
  // Live readings: the proof spec's documented-numbers check leaves them out.
  expect(list).toHaveAttribute("data-live");
  expect(
    within(list)
      .getAllByRole("listitem")
      .map((li) => li.textContent),
  ).toEqual(["3 of 300 voice sessions", "$0.13 reserved of the $20.00 daily cap"]);
  expect(section).toHaveTextContent("voice notes texted to the line");
  expect(section).toHaveTextContent("Each reserves the most it can cost when it starts.");
  expect(section).toHaveTextContent("the model street check");
});

it("says paid voice is off when no daily cap is set", () => {
  render(
    <VoiceSpend
      usage={{ sessions: 0, sessionLimit: 300, chargedMicroUsd: null, capMicroUsd: null }}
    />,
  );
  expect(screen.getByText("Paid voice is off: no daily cap is set.")).toHaveAttribute("data-live");
  expect(screen.queryByRole("list")).toBeNull();
});

it("leads with the crash records, then kernel parity, then the real-comment score", () => {
  render(<ProofPage summary={summary} timings={null} />);
  const order = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
  expect(order.slice(0, 3)).toEqual(["Crash records", "Kernel parity", "Drawn right"]);
});

it("shows Text it instead counts only while it is on", () => {
  const view = render(
    <Texting
      counts={{ on: false, messages: 4, voiceHeard: 1, threads: 2, saved: 1, cap: 10_000 }}
    />,
  );
  expect(view.container).toBeEmptyDOMElement();
  view.rerender(
    <Texting
      counts={{ on: true, messages: 4, voiceHeard: 1, threads: 2, saved: 10_000, cap: 10_000 }}
    />,
  );
  const list = screen.getByRole("list");
  expect(list).toHaveAttribute("data-live");
  expect(
    within(list)
      .getAllByRole("listitem")
      .map((li) => li.textContent),
  ).toEqual([
    "4 messages in, texts and voice notes",
    "1 voice note heard by AssemblyAI",
    "2 threads",
    "10000+ saved after a YES and not taken down",
  ]);
  // Past the message cap, the heard count comes from the messages read, so it is a floor.
  view.rerender(
    <Texting
      counts={{ on: true, messages: 10_000, voiceHeard: 7, threads: 2, saved: 1, cap: 10_000 }}
    />,
  );
  expect(within(screen.getByRole("list")).getAllByRole("listitem")[1]).toHaveTextContent(
    "7+ voice notes heard by AssemblyAI",
  );
});

it("shows the newest Mastra scoring run, or says there is none yet", () => {
  const view = render(<Scoring run={undefined} />);
  expect(screen.getByText("Checking")).toBeInTheDocument();
  view.rerender(<Scoring run={null} />);
  expect(screen.getByText("No run yet.")).toHaveAttribute("data-live");
  const at = Date.UTC(2026, 11, 17, 11, 17, 4);
  view.rerender(
    <Scoring
      run={{
        runId: "3f2c1a9e-run",
        at,
        fixtures: 228,
        scores: {
          legMatch: { right: 227, n: 228 },
          movementMatch: { right: 228, n: 228 },
          streetResolved: { right: 226, n: 228 },
        },
      }}
    />,
  );
  const list = screen.getByRole("list");
  expect(list.closest("[data-live]")).not.toBeNull();
  expect(
    within(list)
      .getAllByRole("listitem")
      .map((li) => li.textContent),
  ).toEqual([
    "227 of 228 on the written approach and exit legs",
    "228 of 228 on the written turn",
    "226 of 228 with every named street found in the transcript",
  ]);
  expect(screen.getByText("3f2c1a9e-run")).toBeInTheDocument();
  // A perfect count must not read as untested: the page says the scorers can fail, with the tests.
  const tests = screen.getByRole("link", { name: "the tests" });
  expect(tests).toHaveAttribute(
    "href",
    "https://github.com/StephenSook/sorry-wave/blob/main/convex/mastraEvals.node.test.ts",
  );
  expect(tests.closest("p")).toHaveTextContent(
    "The scorers can fail: in the tests, a planted wrong leg, turn or street lowers its own count.",
  );
  expect(screen.getByText("2026-12-17 11:17 UTC")).toHaveAttribute(
    "dateTime",
    "2026-12-17T11:17:04.000Z",
  );
});

describe("the scorecard at the top", () => {
  // Test data: a second corner, so the strip adds them up.
  const two: FunctionReturnType<typeof api.proof.summary> = {
    ...summary,
    corners: [
      ...summary.corners,
      { ...summary.corners[0], slug: "nyc-atlantic-flatbush", recordsTotal: 1000 },
    ],
  };
  const save: FunctionReturnType<typeof api.timings.p50> = ALLOWED.timings.map((name) =>
    name === "convex.save_account" ? { name, n: 12, p50: 304.4 } : { name, n: 0, p50: null },
  );
  // Test data: a daily scoring run, its turn count deliberately not perfect.
  const daily = {
    runId: "3f2c1a9e-run",
    at: Date.UTC(2026, 11, 17, 11, 17, 4),
    fixtures: 228,
    scores: {
      legMatch: { right: 227, n: 228 },
      movementMatch: { right: 225, n: 228 },
      streetResolved: { right: 226, n: 228 },
    },
  };
  const strip = () => screen.getByRole("list", { name: "At a glance" });
  const cell = (href: string) =>
    within(strip()).getByRole("link", { name: (_, el) => el.getAttribute("href") === href });

  it("shows four figures, each linking to its section, before any section", () => {
    render(
      <ProofPage summary={two} timings={save} daily={daily} scoring={<Scoring run={daily} />} />,
    );
    const links = within(strip()).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "#proof-records",
      "#proof-scoring",
      "#proof-drawn",
      "#proof-parity",
      "#proof-speed",
    ]);
    for (const a of links) {
      const id = a.getAttribute("href")!.slice(1);
      expect(document.getElementById(id)).not.toBeNull();
    }
    expect(within(strip()).getAllByRole("listitem")).toHaveLength(4);
    expect(cell("#proof-records")).toHaveTextContent(
      `${(manifest.row_count + 1000).toLocaleString("en-US")}crash records at 2 corners`,
    );
    // Reading words: the generated-speech check and the real comments side by side, each
    // with what it measures.
    expect(cell("#proof-scoring").closest("li")).toBe(cell("#proof-drawn").closest("li"));
    expect(cell("#proof-scoring")).toHaveTextContent(
      "225 of 228generated speech at our corners, turn read correctly, scored daily",
    );
    expect(cell("#proof-drawn")).toHaveTextContent(
      `${heldOut.right} of ${heldOut.n}real comments from DC and Boston drawn right, never used to tune the grammar`,
    );
    expect(cell("#proof-drawn")).toHaveTextContent(
      `${heldOut.before.right} of ${heldOut.before.n} before tuning; ${heldOut.refusals} drew no arrow, ${heldOut.wrong} drew the wrong one`,
    );
    // The cell names set B2's two sources.
    expect(Object.values(heldOutManifest.sources).map((s) => s.name)).toEqual([
      "Washington DC Vision Zero Safety, Open Data DC",
      "Boston Vision Zero Safety Concerns (current), City of Boston",
    ]);
    expect(cell("#proof-parity")).toHaveTextContent("Counts match");
    expect(cell("#proof-speed")).toHaveTextContent("304 ms");
    expect(cell("#proof-speed")).toHaveTextContent("median of 12");
    // The strip comes before the first section heading.
    const first = screen.getAllByRole("heading", { level: 2 })[0];
    expect(strip().compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("names the cities set B's comments come from", () => {
    expect(Object.keys(setBManifest.sources)).toEqual(["dc", "bos"]);
  });

  it("keeps set B2 in the strip with no scoring run, and marks the run as live", () => {
    const view = render(<ProofPage summary={summary} daily={null} />);
    expect(within(strip()).queryByRole("link", { name: /generated speech/ })).toBeNull();
    expect(cell("#proof-drawn")).toHaveTextContent(`${heldOut.right} of ${heldOut.n}`);
    view.rerender(<ProofPage summary={summary} daily={daily} scoring={<Scoring run={daily} />} />);
    expect(cell("#proof-scoring").closest("[data-live]")).not.toBeNull();
    expect(cell("#proof-drawn").closest("[data-live]")).toBeNull();
  });

  it("marks the save time as a live reading, and says when it has none", () => {
    const view = render(<ProofPage summary={summary} timings={save} />);
    expect(cell("#proof-speed").closest("li")).toHaveAttribute("data-live");
    expect(cell("#proof-records").closest("li")).not.toHaveAttribute("data-live");
    view.rerender(
      <ProofPage
        summary={summary}
        timings={ALLOWED.timings.map((name) => ({ name, n: 0, p50: null }))}
      />,
    );
    expect(cell("#proof-speed")).toHaveTextContent("Not measured yet");
    // Its longest word is wider than half of a 320 px screen at a 20 px font (e2e/header.spec.ts).
    expect(cell("#proof-speed")).toHaveClass("wrap-anywhere");
  });

  it("shows a failed or missing parity check as it is", () => {
    const view = render(
      <ProofPage summary={{ ...summary, kernelParity: { slug, matches: false } }} />,
    );
    expect(cell("#proof-parity")).toHaveTextContent("Counts differ");
    view.rerender(<ProofPage summary={{ ...summary, kernelParity: null }} />);
    expect(cell("#proof-parity")).toHaveTextContent("Not checked");
  });
});

it("goes to a linked section that appears after the rest of the page", () => {
  // Text it instead reads its own query, so it can arrive after the summary.
  const scrolled = vi.fn();
  const before = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scrolled;
  try {
    window.history.replaceState(null, "", "/");
    navigate("/proof#proof-texting");
    const view = render(<ProofPage summary={summary} timings={timings} />);
    settle();
    expect(scrolled).not.toHaveBeenCalled();
    view.rerender(
      <ProofPage
        summary={summary}
        timings={timings}
        texting={
          <Texting
            counts={{ on: true, messages: 1, voiceHeard: 1, threads: 1, saved: 1, cap: 10_000 }}
          />
        }
      />,
    );
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled.mock.contexts[0]).toBe(document.getElementById("proof-texting"));
  } finally {
    Element.prototype.scrollIntoView = before;
  }
});

describe("the jump links", () => {
  it("lists every section on the page, in order, each pointing at a heading that exists", () => {
    render(
      <ProofPage
        summary={summary}
        timings={timings}
        clerk={
          <section>
            <h2 id="clerk">Corner clerk</h2>
          </section>
        }
        scoring={<Scoring run={null} />}
        voice={<VoiceSpend usage={undefined} />}
        texting={
          <Texting
            counts={{ on: true, messages: 1, voiceHeard: 1, threads: 1, saved: 1, cap: 10_000 }}
          />
        }
      />,
    );
    const nav = screen.getByRole("navigation", { name: "On this page" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual([
      "Crash records",
      "Kernel parity",
      "Drawn right",
      "Scored every day",
      "Sources",
      "What is real",
      "Corner clerk",
      "Speed",
      "Voice spend",
      "Text it instead",
      "Read-only API",
    ]);
    for (const a of links) {
      expect(document.getElementById(a.getAttribute("href")!.slice(1))).not.toBeNull();
    }
  });

  it("leaves out the sections this page does not show", () => {
    render(<ProofPage summary={summary} timings={timings} />);
    const nav = screen.getByRole("navigation", { name: "On this page" });
    const names = within(nav)
      .getAllByRole("link")
      .map((a) => a.textContent);
    for (const gone of ["Scored every day", "Corner clerk", "Voice spend", "Text it instead"])
      expect(names).not.toContain(gone);
  });
});

it("says one voice note and one thread, not one voice notes", () => {
  render(
    <Texting
      counts={{ on: true, messages: 1, voiceHeard: 1, threads: 1, saved: 1, cap: 10_000 }}
    />,
  );
  expect(
    within(screen.getByRole("list"))
      .getAllByRole("listitem")
      .map((li) => li.textContent),
  ).toEqual([
    "1 message in, texts and voice notes",
    "1 voice note heard by AssemblyAI",
    "1 thread",
    "1 saved after a YES and not taken down",
  ]);
});

// The line claims the confirm step only for the web page and the text line, the two surfaces whose
// steps are tested: no save before confirm in CornerLoop.test.tsx, and a YES prompt that states the
// street and turn in convex/photonText.test.ts. It says nothing about the native apps.
it("claims the confirm step only for the web page and the text line", () => {
  expect(CONFIRM_LINE).toMatch(/^No story is saved until you confirm it:/);
  expect(CONFIRM_LINE).toMatch(/the page shows the arrow/);
  expect(CONFIRM_LINE).toMatch(/the text line says the street and turn and waits for YES/);
  expect(CONFIRM_LINE).not.toMatch(/\b(apps?|iOS|iPhone|Android)\b/i);
});
