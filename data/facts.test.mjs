import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  cornersTotal,
  countWithin,
  exportedStrings,
  speechResults,
  partnerUses,
  staleFiles,
} from "../scripts/facts.mjs";
import { scan, undatedCounts, undatedReport } from "../scripts/check-facts.mjs";
import { isoDay, totalAsOf } from "../src/components/freshness";

const read = (path) => readFileSync(path, "utf8");
const facts = () => JSON.parse(read("docs/facts.json"));

describe("fact sheet", () => {
  it("counts the boundary and excludes a test row beyond the radius", () => {
    expect(
      countWithin(
        [
          { x: 3, y: 4 },
          { x: 4, y: 4 },
        ],
        5,
      ),
    ).toBe(1);
    expect(() => countWithin([{ x: null, y: 0 }], 5)).toThrow(/coordinate/);
  });

  it("distinguishes public measurements from private manifest counts for every corner", () => {
    for (const fact of facts().filter((f) => f.name.endsWith(" crash records"))) {
      const slug = fact.name.split(" ")[0];
      const dir = `data/snapshots/${slug}`;
      const manifest = JSON.parse(read(`${dir}/manifest.json`));
      expect(fact.tag).toBe(manifest.records_in_repo ? "MEASURED" : "SOURCED");
      expect(fact.value).toBe(manifest.row_count);
      expect(fact.source).toContain(
        dir + (manifest.records_in_repo ? "/records.json" : "/manifest.json"),
      );
    }
    expect(facts().filter((f) => f.name.endsWith(" crash records"))).toHaveLength(4);
  });

  it("scores heard words with the shipped parser, including a deliberately wrong test label", async () => {
    const row = JSON.parse(read("fixtures/speech/stress-macos-say.json")).rows[0];
    const result = await speechResults([
      row,
      { ...row, expect: row.expect === "LEFT" ? "RIGHT" : "LEFT" },
    ]);
    expect(result).toMatchObject({ takes: 2, voices: 1, correct: 1 });
  });

  it("counts imports, host calls and CLI use, excluding comments and ordinary mentions", () => {
    expect(partnerUses("src/testcase.ts", '// import "assemblyai";\nconst s = "Convex";')).toEqual(
      [],
    );
    expect(partnerUses("src/file.ts", 'import type { X } from "assemblyai/streaming";')).toEqual([
      "AssemblyAI",
    ]);
    expect(partnerUses("convex/file.ts", 'fetch("https://token.assemblyai.com/v1/token")')).toEqual(
      ["AssemblyAI"],
    );
    expect(partnerUses("convex/file.ts", 'await import("@workos-inc/node")')).toEqual(["WorkOS"]);
    expect(partnerUses("scripts/upload.sh", "npx sentry-cli sourcemaps upload")).toEqual([
      "Sentry",
    ]);
    expect(partnerUses("src/file.ts", 'import "convex/react"; import "convex/values"')).toEqual([
      "Convex",
    ]);
  });

  it("requires a call for a partner URL, even when the URL lives in a constant", () => {
    const declaration = 'const url = "https://token.assemblyai.com/v1/token";';
    expect(partnerUses("src/file.ts", declaration)).toEqual([]);
    expect(partnerUses("src/file.ts", declaration + " fetch(url);")).toEqual(["AssemblyAI"]);
  });

  it("counts a Photon import and a URL held in a template or another file's constant", () => {
    expect(partnerUses("convex/p.ts", 'import { Photon } from "@photon-ai/convex";')).toEqual([
      "Photon",
    ]);
    const api = 'const API = "https://api.assemblyai.com";';
    expect(partnerUses("convex/v.ts", api + " fetch(`${API}${path}`);")).toEqual(["AssemblyAI"]);
    expect(partnerUses("convex/v.ts", "fetch(`${path}`);")).toEqual([]);
    const exported = new Map([
      [
        "convex/parse/check.ts",
        exportedStrings(
          "convex/parse/check.ts",
          'export const URL_A = "https://llm-gateway.assemblyai.com/v1";',
        ),
      ],
    ]);
    const caller = 'import { URL_A } from "./parse/check"; fetch(URL_A);';
    expect(partnerUses("convex/g.ts", caller, exported)).toEqual(["AssemblyAI"]);
    expect(partnerUses("convex/g.ts", caller)).toEqual([]);
    // Declaring the constant is not a call.
    expect(
      partnerUses(
        "convex/parse/check.ts",
        'export const URL_A = "https://llm-gateway.assemblyai.com/v1";',
        exported,
      ),
    ).toEqual([]);
  });

  it("reads no host past a template's literal start, and maps an import of .js to its .ts", () => {
    expect(partnerUses("src/a.ts", "fetch(`https://api.workos.com${suffix}/v1`);")).toEqual([]);
    expect(partnerUses("src/a.ts", "fetch(`https://api.workos.com/${path}`);")).toEqual(["WorkOS"]);
    const api = 'const API = "https://api.assemblyai.com";';
    expect(partnerUses("convex/v.ts", api + " fetch(`${API}.example.org${path}`);")).toEqual([]);
    const exported = new Map([
      ["src/api.ts", exportedStrings("src/api.ts", 'export const U = "https://api.workos.com/";')],
    ]);
    const caller = 'import { U } from "./api.js"; fetch(U);';
    expect(partnerUses("src/b.ts", caller, exported)).toEqual(["WorkOS"]);
  });

  it("reports drift in either output without writing it", () => {
    const outputs = { "docs/facts.json": "[]", "docs/FACTS.md": "# Test data" };
    expect(staleFiles(outputs, (path) => outputs[path])).toEqual([]);
    expect(staleFiles(outputs, (path) => outputs[path] + " ")).toEqual(Object.keys(outputs));
  });
});

describe("numbers in public copy", () => {
  it("rejects an invented count in a scratch copy of README and accepts the original", () => {
    const original = read("README.md");
    const planted = original + "\nWe recorded 9,876,543 crashes.\n";
    expect(scan("README.md", planted, facts()).errors.join(" ")).toMatch(/README.md.*9,876,543/);
    expect(scan("README.md", original, facts()).errors).toEqual([]);
  });

  it("limits exemptions to the syntax they describe", () => {
    const text =
      "7. React 19 on 2026-12-16 at localhost:5173, `npm run e2e`, [link](https://a/4321)";
    expect(scan("README.md", text, []).errors).toEqual([]);
    const bad = scan("README.md", "19 crashes, 5173 voices, 17.25%, [9876](https://a/4321)", []);
    expect(bad.errors).toHaveLength(4);
  });

  it("checks the full log above its dated entries, counts them, and names historical gaps", () => {
    const log = read("docs/BUILD-LOG.md");
    const result = scan("docs/BUILD-LOG.md", log, facts());
    expect(result.errors).toEqual([]);
    expect(result.warnings.join(" ")).toMatch(/NOT VERIFIED.*3 of 3/);
    expect(result.logCount).toBeGreaterThan(0);
    const above = log.replace("\n## Log\n", "\nWe heard 8888 stories.\n\n## Log\n");
    expect(scan("docs/BUILD-LOG.md", above, facts()).errors.join(" ")).toContain("8888");
    const inLog = log.replace("\n## Log\n", "\n## Log\n\nA run took 8888 ms.\n");
    expect(scan("docs/BUILD-LOG.md", inLog, facts()).errors).toEqual([]);
  });

  it("checks the whole full log when the Log heading is missing", () => {
    const text = "Intro\n\n### 2026-12-16 - a run\nWe heard 8888 stories.\n";
    expect(scan("docs/BUILD-LOG.md", text, facts()).errors.join(" ")).toContain("8888");
  });

  it("checks every number in hackathon.md, its log entries included, but not their SHAs", () => {
    const log = read("hackathon.md");
    expect(scan("hackathon.md", log, facts()).errors).toEqual([]);
    const planted = log + "\n### 2026-12-22 - 1234567\n\nWe heard 8888 stories.\n";
    const { errors } = scan("hackathon.md", planted, facts());
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("8888");
  });

  it("does not hide a larger number ending in the digits of a historical claim", () => {
    expect(
      scan("docs/BUILD-LOG.md", "32 planted in the real files", facts()).errors.join(" "),
    ).toContain("32");
  });

  it("reads a number at the start of a rendered paragraph as text, not Markdown", () => {
    expect(scan("/proof", "987654. That was the total.", facts()).errors.join(" ")).toContain(
      "987654",
    );
  });
});

it("scans counts beside snapshot hashes and dataset IDs on /proof", () => {
  const snapshot = JSON.parse(read("data/snapshots/chi-halsted-roosevelt/manifest.json"));
  const text = `sha256 ${snapshot.sha256} Crashes ${snapshot.dataset_ids[0]} Vehicles ${snapshot.dataset_ids[1]}`;
  expect(scan("/proof", text, []).errors).toEqual([]);
  const planted = scan("/proof", text + " 987654 crashes. sha256 123456", []);
  expect(planted.errors).toHaveLength(2);
  expect(planted.errors.join(" ")).toMatch(/987654.*123456/);
});

it("matches percentages only to verified percentage facts", () => {
  // Test data. A count with the same digits is not a percentage.
  const rows = [
    { name: "Test rate (%)", value: 22.5, tag: "MEASURED" },
    { name: "Test count", value: 17, tag: "MEASURED" },
    { name: "Test guess (%)", value: 91, tag: "NOT VERIFIED" },
  ];
  expect(scan("/proof", "22.5% of 17", rows).errors).toEqual([]);
  const planted = scan("/proof", "17% or 91% or 22.6% or 22.5 comments", rows);
  expect(planted.count).toBe(4);
  expect(planted.errors).toHaveLength(4);
});

describe("the total across corners", () => {
  // Test data: one city baked again four days after the other corners.
  const counts = [
    { name: "a crash records", value: 384, tag: "MEASURED", asOf: "2026-12-20" },
    { name: "b crash records", value: 162, tag: "SOURCED", asOf: "2026-12-16" },
    { name: "c crash records", value: 674, tag: "MEASURED", asOf: "2026-12-18" },
  ];

  it("carries its oldest corner's day, the same day the Proof page shows", () => {
    const total = cornersTotal(counts);
    expect(total.value).toBe(1220);
    expect(total.asOf).toBe("2026-12-16");
    expect(total.asOf).toBe(isoDay(totalAsOf(counts.map((c) => ({ retrievedAt: c.asOf })))));
  });

  it("is only as sure as its least sure corner", () => {
    expect(cornersTotal(counts).tag).toBe("SOURCED");
    expect(cornersTotal(counts.filter((c) => c.tag === "MEASURED")).tag).toBe("MEASURED");
  });
});

describe("crash counts carry the day they were on file", () => {
  // Test data: two dated counts, one undated other fact.
  const rows = [
    { name: "Test corner crash records", value: 384, tag: "MEASURED", asOf: "2026-12-16" },
    { name: "Test total crash records", value: 1382, tag: "SOURCED", asOf: "2026-12-16" },
    { name: "Test corners", value: 4, tag: "MEASURED" },
  ];
  const errors = (text, opts) => undatedCounts("README.md", text, rows, opts).errors;

  it("fails a count with no day, and one with another day", () => {
    expect(errors("384 crash records on file.")).toEqual([
      'README.md:1: 384 crash count does not say "as of 2026-12-16"',
    ]);
    expect(errors("384 crash records on file as of 2026-12-15.")).toEqual([
      "README.md:1: 384 crash count is dated 2026-12-15, not 2026-12-16",
    ]);
    expect(errors("384 crash records on file as of 2026-12-16.")).toEqual([]);
    expect(errors("384 crashes on file as of Dec 16, 2026, within 40 m.")).toEqual([]);
  });

  it("needs the day in the same sentence", () => {
    expect(errors("384 crash records on file. As of 2026-12-16, nothing else.")).toHaveLength(1);
    expect(errors("384 crash records\non file as of 2026-12-16.")).toHaveLength(1);
  });

  it("ends a sentence at its closing quote, bracket or bold mark", () => {
    const missing = ['README.md:1: 384 crash count does not say "as of 2026-12-16"'];
    const next = "As of 2026-12-16, 1,382 crashes as of 2026-12-16.";
    expect(errors(`"We hold 384 crashes on file." ${next}`)).toEqual(missing);
    expect(errors(`(We hold 384 crashes on file.) ${next}`)).toEqual(missing);
    expect(errors(`**We hold 384 crashes on file.** ${next}`)).toEqual(missing);
  });

  it("never takes the day of another number in brackets", () => {
    expect(
      errors(
        "384 crashes on file (with 228 takes as of 2026-12-16), 1,382 crashes as of 2026-12-16.",
      ),
    ).toEqual(['README.md:1: 384 crash count does not say "as of 2026-12-16"']);
    expect(errors("384 crashes on file (as of 2026-12-16).")).toEqual([]);
    expect(errors("384 crashes on file (within 40 m as of 2026-12-16).")).toEqual([]);
  });

  it("counts a value only crash counts hold, even with no crash word", () => {
    expect(errors("Of those, 384 sit within 40 m.")).toHaveLength(1);
    expect(errors("1,382 at all corners as of 2026-12-16.")).toEqual([]);
  });

  it("counts any number before a crash word, and fails one with no dated fact", () => {
    expect(errors("We hold 17 crash records as of 2026-12-16.")).toEqual([
      "README.md:1: 17 is a crash count with no asOf in docs/facts.json",
    ]);
    expect(errors("Two crashes on file.")).toHaveLength(1);
  });

  it("skips a number that another number or a rate word separates from the crash word", () => {
    expect(errors("4 corners, 1,382 crash records on file as of 2026-12-16.")).toEqual([]);
    expect(errors("Yellow points rise, one for each crash record.")).toEqual([]);
    expect(errors("At most 9 per record.")).toEqual([]);
    expect(errors("98% of crash records")).toEqual([]);
  });

  it("gives each count its own day, never another count's", () => {
    expect(
      errors("384 crashes on file as of 2026-12-16, 1,382 crash records on file as of 2026-12-15."),
    ).toEqual(["README.md:1: 1,382 crash count is dated 2026-12-15, not 2026-12-16"]);
    expect(errors("384 crashes on file as of 2026-12-16, 1,382 crash records on file.")).toEqual([
      'README.md:1: 1,382 crash count does not say "as of 2026-12-16"',
    ]);
    // A day after the next count is that count's, not this one's.
    expect(errors("384 crashes on file, 1,382 crash records on file as of 2026-12-16.")).toEqual([
      'README.md:1: 384 crash count does not say "as of 2026-12-16"',
    ]);
    // A day before the sentence's first count is that count's.
    expect(errors("As of 2026-12-16, the corners hold 384 crashes.")).toEqual([]);
  });

  it("gives a day that opens a clause to the next count, never to the count before it", () => {
    expect(
      errors(
        "As of 2026-12-15, Chicago had 384 crashes, and as of 2026-12-16 the app covered 4 corners.",
      ),
    ).toEqual(["README.md:1: 384 crash count is dated 2026-12-15, not 2026-12-16"]);
    expect(
      errors(
        "As of 2026-12-16, Chicago had 384 crashes, and as of 2026-12-16 the corners had 1,382 crashes.",
      ),
    ).toEqual([]);
    // One day dates one count.
    expect(errors("As of 2026-12-16, 384 crashes and 1,382 crash records.")).toEqual([
      'README.md:1: 1,382 crash count does not say "as of 2026-12-16"',
    ]);
  });

  it("never reads the digits of a written day as a count", () => {
    expect(errors("As of 2026-12-16, the crash count is 384.")).toEqual([]);
    expect(errors("As of Dec 16, 2026, 4 corners hold 1,382 crash records.")).toEqual([]);
  });

  it("on a live page, accepts a later check day but never an earlier one", () => {
    const live = { live: true };
    expect(errors("384 crashes on file as of 2026-12-19.", live)).toEqual([]);
    expect(errors("384 crashes on file as of 2026-12-19.")).toHaveLength(1);
    expect(errors("384 crashes on file as of 2026-12-15.", live)).toHaveLength(1);
    expect(errors("384 crashes on file.", live)).toHaveLength(1);
  });

  it("passes every committed surface, and fails each with one date taken out", () => {
    const captions = Object.values(JSON.parse(read("docs/images/writeup/captions.json"))).join(
      "\n",
    );
    for (const [file, text] of [
      ["README.md", read("README.md")],
      ["docs/images/writeup/captions.json", captions],
    ]) {
      const ok = undatedCounts(file, text, facts());
      expect(ok.errors).toEqual([]);
      expect(ok.counts).toBeGreaterThanOrEqual(5);
      const planted = text.replace(" as of 2026-12-16", "");
      expect(undatedCounts(file, planted, facts()).errors).toHaveLength(1);
    }
  });

  it("needs the crash report's own line, on the facts' day", () => {
    const html = read("public/stats/report.html");
    expect(undatedReport(html, facts())).toEqual([]);
    expect(undatedReport(html.replace("on file as of", "on file"), facts())).toHaveLength(1);
    const later = html.replace(/(?<=is on file as of\s+<strong>)2026-12-16/, "2026-12-17");
    expect(later).not.toBe(html);
    expect(undatedReport(later, facts())).toHaveLength(1);
  });
});
