import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as setup } from "@playwright/test";
import { localConvex, localConvexEnv, ROOT, setGeorgiaRowsPublic } from "./local-convex";

// Seeds the local e2e backend before any spec runs.
//
// The seed takes every corner file in data/corners. NYC and Chicago get their real snapshots from
// data/snapshots. Real Georgia rows never live in the repo: Chastain Rd x Frey Rd gets SYNTHETIC
// TEST DATA instead: made-up dots that are not
// real crashes, written to a temporary folder outside the repo with a matching test manifest,
// and seeded through the same `npm run seed` script. Every one of their keys starts with
// "SYNTHETIC-TEST-". They exist only in this local test database. `npm run seed` puts the
// real Georgia snapshot back for local work. The other Georgia corner gets no rows here, so the
// seed leaves it as it is (or creates it empty, off the page).

const GA = "ga-chastain-frey";
const CORNER_FILES = readdirSync(join(ROOT, "data/corners")).filter((f) => f.endsWith(".json"));

/** Synthetic test dots: a fixed spiral inside the 40 m circle, labelled as test data. */
function syntheticGeorgiaRows() {
  const types = ["01-Angle", "03-Rear End", "04-Sideswipe-Same Direction", null];
  return Array.from({ length: 24 }, (_, i) => {
    const angle = i * 2.399963;
    const r = 4 + (i % 12) * 2.8;
    const day = String(1 + (i % 28)).padStart(2, "0");
    return {
      collisionType: types[i % types.length],
      date: `2025-${String(1 + (i % 12)).padStart(2, "0")}-${day}T12:00:00Z`,
      pedBike: null,
      sourceKey: `SYNTHETIC-TEST-${String(i + 1).padStart(3, "0")}`,
      vehicles: [],
      x: Math.round(Math.cos(angle) * r * 100) / 100,
      y: Math.round(Math.sin(angle) * r * 100) / 100,
    };
  });
}

setup("seed the local backend for e2e", async () => {
  setup.setTimeout(180_000);
  // Georgia rows start hidden, as in production when the switch is off.
  setGeorgiaRowsPublic(false);
  localConvex(["env", "set", "SW_CLERK_MODE", "bypass"]);

  const dir = mkdtempSync(join(tmpdir(), "sorry-wave-e2e-"));
  try {
    const data = join(dir, "data");
    const privateDir = join(dir, "private");
    mkdirSync(join(data, "corners"), { recursive: true });
    for (const file of CORNER_FILES) {
      const slug = file.slice(0, -".json".length);
      cpSync(join(ROOT, "data/corners", file), join(data, "corners", file));
      if (slug !== GA) {
        cpSync(join(ROOT, "data/snapshots", slug), join(data, "snapshots", slug), {
          recursive: true,
        });
      }
    }

    const rows = Buffer.from(JSON.stringify(syntheticGeorgiaRows()));
    mkdirSync(join(privateDir, "baked", GA), { recursive: true });
    writeFileSync(join(privateDir, "baked", GA, "records.json"), rows);
    const manifest = {
      source: "SYNTHETIC TEST DATA for the e2e suite. Not real crashes.",
      center_name: "Chastain Rd x Frey Rd, Kennesaw, GA",
      radius_m: 40,
      window_start: "2025-01-01",
      window_end: "2025-12-28",
      retrieved_at: "2026-01-02T00:00:00Z",
      row_count: 24,
      flagged_count: 0,
      missing_coords_count: 0,
      sha256: createHash("sha256").update(rows).digest("hex"),
      records_in_repo: false,
    };
    const realManifest = JSON.parse(
      readFileSync(join(ROOT, "data/snapshots", GA, "manifest.json"), "utf8"),
    );
    mkdirSync(join(data, "snapshots", GA), { recursive: true });
    writeFileSync(
      join(data, "snapshots", GA, "manifest.json"),
      JSON.stringify({ ...realManifest, ...manifest }),
    );

    // The local backend runs the daily records refresh too (convex/crons.ts), and a kept
    // local deployment may hold records it added. This backend is a throwaway, so the seed
    // drops them rather than stop on the re-seed guard.
    const args = ["--data-dir", data, "--private-dir", privateDir, "--discard-refresh"];
    execFileSync("node", ["scripts/seed.mjs", ...args], {
      cwd: ROOT,
      env: localConvexEnv(),
      stdio: "inherit",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
