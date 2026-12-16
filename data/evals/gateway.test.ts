import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkOf,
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

  it("treats a failed call as no check, and an unchecked answer as refused", () => {
    const c = cases[0];
    const row = recording(() => "not json").get(c.id)!;
    expect(checkOf({ ...row, status: 429 }, c)).toBeNull();
    expect(checkOf(row, c)).toEqual({ ok: false, reason: "BAD_SHAPE" });
  });
});
