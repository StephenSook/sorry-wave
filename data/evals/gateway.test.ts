import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gatewayRequest, GATEWAY_MODEL } from "../../convex/parse/gatewayCheck";
import {
  billOf,
  checkOf,
  compareModels,
  latencyOf,
  matchRecording,
  requestSha256,
  setBResult,
  type Recorded,
} from "../../scripts/evals/run_gateway";
import { buildCorner, readItems, score } from "../../scripts/evals/run_text";

const manifest = JSON.parse(readFileSync("data/evals/setB/manifest.json", "utf8"));
const items = readItems(readFileSync("data/evals/setB/items.jsonl"), manifest.sha256);
const cases = items.map((it) => ({
  id: it.id,
  text: it.text,
  corner: buildCorner(it.id, it.streets),
}));

function recording(content: (id: string) => string, status = 200) {
  return new Map<string, Recorded>(
    cases.map((c) => [
      c.id,
      {
        id: c.id,
        model: "m",
        requestSha256: requestSha256(c.text, c.corner),
        status,
        content: content(c.id),
        inputTokens: 300,
        outputTokens: 50,
      },
    ]),
  );
}

describe("model street check eval", () => {
  it("refuses a recording made from a different request", () => {
    const rec = recording(() => "");
    const first = rec.get(cases[0].id)!;
    rec.set(cases[0].id, { ...first, requestSha256: "0".repeat(64) });
    expect(() => matchRecording(cases, rec, "set B")).toThrow(/has changed since it was recorded/);
  });

  it("refuses a recording that misses a comment", () => {
    const rec = recording(() => "");
    rec.delete(cases[0].id);
    expect(() => matchRecording(cases, rec, "set B")).toThrow(/recorded answers for/);
  });

  it("scores exactly the grammar when every call failed", () => {
    const result = setBResult(
      items,
      recording(() => "", 500),
      [],
    );
    expect(result.withModel).toEqual(score(items));
    expect(result.failedCalls).toBe(items.length);
    expect(result.reasons).toEqual({ CALL_FAILED: items.length });
  });

  it("puts every item in one cell of the grammar-against-model table", () => {
    const result = setBResult(
      items,
      recording(() => "", 500),
      [],
    );
    const grammar = score(items);
    // With every call failed, the model changes nothing, so the table is the grammar alone.
    expect(result.disagreement).toEqual({
      changed: 0,
      bothRight: grammar.right,
      fixedFromRefused: 0,
      fixedFromWrong: 0,
      broke: 0,
      neitherRight: grammar.n - grammar.right,
      falseDrawsAdded: 0,
    });
  });

  it("reports call times against the site's timeout, counting only answered calls", () => {
    const rows = [100, 300, 900, 2500, 1200].map((latencyMs, i) => ({
      id: String(i),
      model: "m",
      requestSha256: "",
      status: 200,
      content: "",
      inputTokens: 0,
      outputTokens: 0,
      latencyMs,
    }));
    const failed = { ...rows[0], id: "x", status: 500, latencyMs: 9999 };
    expect(latencyOf([...rows, failed])).toEqual({
      measured: 5,
      p50Ms: 900,
      p95Ms: 2500,
      maxMs: 2500,
      timeoutMs: 2000,
      overTimeout: 1,
    });
    expect(latencyOf([{ ...rows[0], latencyMs: undefined }])).toBeNull();
  });

  it("treats a failed call as no check, and an unchecked answer as refused", () => {
    const c = cases[0];
    const row = recording(() => "not json").get(c.id)!;
    expect(checkOf({ ...row, status: 429 }, c)).toBeNull();
    expect(checkOf(row, c)).toEqual({ ok: false, reason: "BAD_SHAPE" });
  });
});

describe("a candidate model beside the live one", () => {
  const run = { model: "candidate", dir: "unused/", usd: { input: 0.35, output: 1 } };
  const row = {
    ...recording(() => "")
      .values()
      .next().value!,
  };

  it("gets the live request with only the model's name changed", () => {
    const { text, corner } = cases[0];
    expect(gatewayRequest(text, corner, "candidate")).toEqual({
      ...gatewayRequest(text, corner),
      model: "candidate",
    });
    expect(gatewayRequest(text, corner).model).toBe(GATEWAY_MODEL);
  });

  it("bills its own price, and counts an attempt with no answer at the worst case", () => {
    expect(billOf(run, row, 900)).toBeCloseTo(300 * 0.35 + 50);
    expect(billOf(run, { ...row, attempts: 3 }, 900)).toBeCloseTo(300 * 0.35 + 50 + 1800);
    const lost = { ...row, status: 0, inputTokens: 0, outputTokens: 0 };
    expect(billOf(run, lost, 900)).toBe(2700);
  });

  // Set B items that the grammar alone gets right: a check that answers nothing keeps them.
  const none = () =>
    JSON.stringify({
      kind: "none",
      fromStreet: "",
      fromQuote: "",
      movement: "NONE",
      movementQuote: "",
    });
  const timed = (content: (id: string) => string, latencyMs: number, status = 200) =>
    new Map([...recording(content, status)].map(([id, r]) => [id, { ...r, latencyMs }]));
  const dev = (right: number, wrong: number, overTimeout = 0) =>
    ({
      modelMovementRight: right,
      modelMovementWrong: wrong,
      latency: { overTimeout },
    }) as unknown as Parameters<typeof compareModels>[3]["live"];
  const compare = (candidate: Map<string, Recorded>, d = dev(18, 0)) =>
    compareModels(items, timed(none, 900), candidate, { live: dev(18, 0), candidate: d }, run);

  it("says switch only when every part of the rule holds", () => {
    expect(compare(timed(none, 900))).toMatchObject({ switch: true, better: [], worse: [] });
    expect(compare(timed(none, 2001)).rule.noCallOverTimeout).toBe(false);
    expect(compare(timed(none, 900), dev(18, 0, 1)).rule.noCallOverTimeout).toBe(false);
    expect(compare(timed(none, 900), dev(17, 0)).rule.devNoFewerRight).toBe(false);
    expect(compare(timed(none, 900), dev(19, 1)).rule.devNoneWrong).toBe(false);
    expect(compare(timed(none, 900, 500)).rule.everyCallAnswered).toBe(false);
    for (const bad of [timed(none, 2001), timed(none, 900, 500)]) {
      expect(compare(bad).switch).toBe(false);
    }
  });

  it("lists an item the live model has right and the candidate loses", () => {
    const live = JSON.parse(readFileSync("data/evals/gateway/setB-result.json", "utf8"));
    const rows = readFileSync("data/evals/gateway/setB.jsonl", "utf8").trimEnd().split("\n");
    const recorded = new Map<string, Recorded>(
      rows.map((line) => JSON.parse(line) as Recorded).map((r) => [r.id, r]),
    );
    const d = { live: dev(18, 0), candidate: dev(18, 0) };
    const result = compareModels(items, recorded, timed(none, 900), d, run);
    // The live model fixed one item and added one false draw; a silent candidate does neither.
    expect(live.disagreement).toMatchObject({ fixedFromWrong: 1, falseDrawsAdded: 1, broke: 0 });
    expect([result.worse.length, result.better.length]).toEqual([1, 1]);
    expect(result.rule).toMatchObject({ noFewerRight: false, noItemWorse: false });
    expect(result.switch).toBe(false);
  });
});
